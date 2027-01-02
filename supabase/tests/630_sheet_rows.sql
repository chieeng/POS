-- The Google Sheet copy (SYS-05; the decision of Jan 1, 2027), database part: the rows of every
-- tab, the line each one keeps, and what still waits to be sent. Nothing here talks to Google.
begin;
select * from no_plan();
select tests.fixture();

-- ---- A store with a day of sales, two stores' attendance, a pay run and utang ----------------------
-- Fixed past days of the running year would fall outside it in early January, so the year here is
-- the one of "today", and the days are today and yesterday.
create temp table t as select private.manila_today() as today, extract(year from private.manila_today())::int as year,
  date_trunc('month', private.manila_today())::date as month;
create function pg_temp.at(p_back int, p_time time) returns timestamptz language sql as
  $$ select (private.manila_today() - p_back + p_time) at time zone 'Asia/Manila' $$;

insert into public.work_places (id, branch_id, name) values ('00000000-0000-4000-8000-00000000b002', 'tmain', 'Market branch');
insert into auth.users (instance_id, id, aud, role, email) values
  ('00000000-0000-0000-0000-000000000000', tests.uid('clerk'), 'authenticated', 'authenticated', 'clerk@tests.pos');
insert into public.profiles (id, display_name, email, role, branch_id, place_id)
values (tests.uid('clerk'), 'Clerk', 'clerk@tests.pos', 'attendance', 'tmain', '00000000-0000-4000-8000-00000000b002');
update public.profiles set created_at = now() - interval '400 days';

insert into public.categories (id, branch_id, name) values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Drinks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, reorder_level) values
  ('00000000-0000-4000-8000-00000000a001', 'tmain', '00123', 'Cola', '00000000-0000-4000-8000-0000000000c1', 'bottle', 75, 43, 10),
  ('00000000-0000-4000-8000-00000000a002', 'tmain', 'CH-1', '=Chips', '00000000-0000-4000-8000-0000000000c1', 'pack', 26, 5, 12);
insert into public.product_costs (product_id, branch_id, cost_price) values ('00000000-0000-4000-8000-00000000a001', 'tmain', 61.1234);
insert into public.customers (id, branch_id, name, phone, credit_limit, balance, created_by, created_by_name)
values ('00000000-0000-4000-8000-0000000000d1', 'tmain', 'Aling Secret', '09170000000', 1000, 0, tests.uid('owner'), 'Owner');
insert into public.drawer_sessions (id, branch_id, business_date, status, opened_by, opened_by_name, opened_at, open_device_tag, opening_cash)
select '00000000-0000-4000-8000-0000000000e1', 'tmain', today, 'open', tests.uid('sales'), 'Sales', now(), 'S1S1', 1000 from t;

create function pg_temp.sale(p_id text, p_back int, p_time time, p_who text, p_method text, p_qty numeric, p_product text, p_price numeric, p_cost numeric)
returns void language sql as $$
  insert into public.sales (id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag, subtotal, total, created_at, synced_at, session_id, customer_id, customer_name)
  values (('00000000-0000-4000-8000-0000000f' || p_id)::uuid, 'tmain',
    'S1-20270101-S1S1-' || p_id::int, tests.uid(p_who), initcap(p_who), 'S1S1', p_qty * p_price, p_qty * p_price, pg_temp.at(p_back, p_time), now(),
    '00000000-0000-4000-8000-0000000000e1',
    case when p_method = 'credit' then '00000000-0000-4000-8000-0000000000d1'::uuid end, case when p_method = 'credit' then 'Aling Secret' end);
  insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, line_total, unit_cost)
  values (('00000000-0000-4000-8000-0000000f' || p_id)::uuid, 1, ('00000000-0000-4000-8000-00000000' || p_product)::uuid, 'Old name', 'X', 'pc', p_qty, p_price, p_qty * p_price, p_cost);
  insert into public.sale_payments (sale_id, line_no, branch_id, method, amount)
  values (('00000000-0000-4000-8000-0000000f' || p_id)::uuid, 1, 'tmain', p_method, p_qty * p_price);
$$;
select pg_temp.sale('0001', 0, '08:12', 'sales', 'cash', 2, 'a001', 75, 60);
select pg_temp.sale('0002', 0, '09:05', 'special', 'credit', 4, 'a002', 26, null);
select pg_temp.sale('0003', 0, '10:31', 'sales', 'cash', 1, 'a001', 75, 60);
select pg_temp.sale('0004', 1, '23:59', 'sales', 'cash', 3, 'a001', 75, 60);
update public.customers set balance = 104 where id = '00000000-0000-4000-8000-0000000000d1';
insert into public.credit_ledger (branch_id, customer_id, type, amount, balance_after, sale_id, user_id, user_name, device_tag)
values ('tmain', '00000000-0000-4000-8000-0000000000d1', 'charge', 104, 104, '00000000-0000-4000-8000-0000000f0002', tests.uid('special'), 'Special', 'S1S1');

insert into public.pay_rates (user_id, branch_id, daily_rate, updated_by) values (tests.uid('sales'), 'tmain', 543.21, tests.uid('owner'));
update public.branches set features = features || '{"payroll": true}' where id = 'tmain';
insert into public.attendance (branch_id, user_id, user_name, work_date, kind, in_at, out_at, start_type, late_minutes, day_type, day_credit,
  overtime_minutes, flags, rules, note, in_location, in_distance_m, in_accuracy_m)
select 'tmain', tests.uid(w), initcap(w), today, 'worked', pg_temp.at(0, '07:52'), case when w = 'sales' then pg_temp.at(0, '18:02') end,
  'morning', case when w = 'sales' then 20 else 0 end, case when w = 'sales' then 'whole' end, case when w = 'sales' then 1 end,
  case when w = 'sales' then 2 else 0 end, case when w = 'sales' then array['edited', 'location_not_read'] else array['location_not_verified'] end,
  case when w = 'sales' then '{"lateRule": "minutes", "paidMinutesPerDay": 480}'::jsonb else '{"lateRule": "flat", "lateFlat": 50}' end,
  case when w = 'sales' then 'Forgot his phone' end, case when w = 'clerk' then 'not_verified' end, case when w = 'clerk' then 1230 end, case when w = 'clerk' then 40.4 end
from t, unnest(array['sales', 'clerk']) as w;
insert into public.payroll_runs (id, branch_id, period_start, period_end, status, created_by, finalized_at, finalized_by, place_id)
select '00000000-0000-4000-8000-0000000000aa', 'tmain', today, today, 'finalized', tests.uid('owner'), now(), tests.uid('owner'),
  '00000000-0000-4000-8000-00000000b002' from t;
insert into public.payslips (run_id, branch_id, user_id, user_name, role, daily_rate, day_credit, gross, late_deduction, additions, deductions, net)
values ('00000000-0000-4000-8000-0000000000aa', 'tmain', tests.uid('clerk'), 'Clerk', 'attendance', 612.55, 2, 1225.10, 0, 0, 200, 1025.10);

-- ---- Helpers ------------------------------------------------------------------------------------------
-- A tab's rows as they wait to be sent, in this year's file, by line; without the months' own
-- lines (650_sheet_months.sql).
create function pg_temp.lines(p_tab text) returns jsonb language sql as $$
  select coalesce(jsonb_agg(r.cells order by r.row_no), '[]') from private.sheet_rows r
  join private.sheet_files f on f.id = r.file_id and f.branch_id = 'tmain' and f.year = (select year from t)
  join private.sheet_layout() l on l.tab = r.tab and l.name = p_tab
  where r.cells is not null and r.row_no % 1000000 <> 0;
$$;
create function pg_temp.waiting() returns bigint language sql as
  $$ select count(*) from private.sheet_rows where cells is not null $$;
-- What the server function does when Google took everything.
create function pg_temp.send() returns void language sql as $$
  select public.sheet_sent(f.id, (select jsonb_agg(x - 'cells') from jsonb_array_elements(public.sheet_batch(f.id, k, 5000)) x))
  from private.sheet_files f, unnest(array['store', 'private']) k where jsonb_array_length(public.sheet_batch(f.id, k, 1)) > 0;
$$;
create function pg_temp.file() returns int language sql as $$ select f.id::int from private.sheet_files f, t where f.branch_id = 'tmain' and f.year = t.year $$;
create function pg_temp.fill() returns void language plpgsql as $$
begin
  for i in 1..60 loop perform private.sheet_refresh(); end loop;
end $$;
create function pg_temp.day(p_day date) returns int language sql as $$ select p_day - date '1899-12-30' $$;

create function pg_temp.drawer() returns table (line text) language sql as $$
  select concat_ws(' | ', c ->> 2, c ->> 3, c ->> 4, c ->> 5) from jsonb_array_elements((
    select jsonb_agg(r.cells) from private.sheet_rows r join private.sheet_files f on f.id = r.file_id, t
    where f.year = t.year and f.branch_id = 'tmain' and r.day = t.today and r.cells is not null and r.row_no % 1000000 <> 0
      and r.tab = (select l.tab from private.sheet_layout() l where l.name = 'Drawer details'))) c;
$$;

-- ---- Nothing happens until the files are connected -----------------------------------------------------
select private.sheet_refresh();
select is((select count(*) from private.sheet_rows), 0::bigint, 'no files: no rows, no space used');
select is(public.sheet_batch(1, 'store', 100), '[]'::jsonb, 'and nothing to send');

create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'ok'; exception when others then return sqlerrm; end $$;
select is(pg_temp.try($$select private.sheet_connect('tmain', 2027, 'nonsense', 'abcdefghijklmnopqrstuvwx')$$), 'invalid_input', 'a link that is not a sheet');
select is(pg_temp.try($$select private.sheet_connect('tmain', 2027, 'abcdefghijklmnopqrstuvwx', 'abcdefghijklmnopqrstuvwx')$$), 'same_file',
  'the store file is never also the private one');
select is(pg_temp.try($$select private.sheet_connect('nowhere', 2027, 'abcdefghijklmnopqrstuvwx', 'bbcdefghijklmnopqrstuvwx')$$), 'invalid_input', 'a store that exists');
select is(pg_temp.try(format($$select private.sheet_connect('tmain', %s, 'https://docs.google.com/spreadsheets/d/STORE-file_%s0000000000/edit#gid=0', 'PRIVATE-file_%s00000000')$$, y, y, y)),
  'ok', 'a whole link or only the id')
from t, unnest(array[year, year - 1]) as y;
select is((select store_id from private.sheet_files f, t where f.year = t.year), format('STORE-file_%s0000000000', (select year from t)), 'the id is read from the link');
select is(pg_temp.try(format($$select private.sheet_connect('tother', %s, 'PRIVATE-file_%s00000000', 'cbcdefghijklmnopqrstuvwx')$$, year, year)),
  'same_file', 'nor is a file used twice') from t;

select pg_temp.fill();

-- ---- The store file ------------------------------------------------------------------------------------
select is((select jsonb_agg(name order by place) from private.sheet_layout() with ordinality as l (tab, kind, name, span, columns, place) where kind = 'store'),
  '["Summary", "By day", "By week", "By month", "By seller", "By payment", "Items sold", "Sales", "Cash drawer", "Products", "Attendance", "Days worked"]'::jsonb, 'twelve tabs in the store file');
select is((select jsonb_agg(name order by place) from private.sheet_layout() with ordinality as l (tab, kind, name, span, columns, place) where kind = 'private'),
  '["Profit", "Items cost", "Drawer details", "Utang", "Payroll", "Month pay", "Attendance pay", "Costs"]'::jsonb, 'eight in the private one');

select is(pg_temp.lines('By day') -> -1, jsonb_build_array(pg_temp.day(today), 3, 329.00, 0, 329.00), 'By day: sales, amount, refunds, net') from t;
select is(pg_temp.lines('Items sold') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(today), 'Cola', 'bottle', 3.000, 225.00),
    jsonb_build_array(pg_temp.day(today), '=Chips', 'pack', 4.000, 104.00)), true, 'Items sold: under the name of now, as in Reports') from t;
select is((select jsonb_agg(x.v order by x.n) from jsonb_array_elements(pg_temp.lines('Sales')) with ordinality as x (v, n), t where x.v -> 1 = to_jsonb(pg_temp.day(today))), jsonb_build_array(
    jsonb_build_array('S1-20270101-S1S1-1', pg_temp.day(today), '8:12 AM', 'Sales', 'Cash', 150.00, 0, 'Done'),
    jsonb_build_array('S1-20270101-S1S1-2', pg_temp.day(today), '9:05 AM', 'Special', 'Utang', 104.00, 0, 'Done'),
    jsonb_build_array('S1-20270101-S1S1-3', pg_temp.day(today), '10:31 AM', 'Sales', 'Cash', 75.00, 0, 'Done')), 'Sales: every receipt, no customer') from t;
select is(pg_temp.lines('Cash drawer') -> -1, jsonb_build_array(pg_temp.day(today), 1000.00, '', '', '', 'Open'),
  'Cash drawer: an open drawer never says what should be in it') from t;
select is(pg_temp.lines('Products'), '[["CH-1", "=Chips", "Drinks", "pack", 26.00, 5.000, 12.000, "Yes"], ["00123", "Cola", "Drinks", "bottle", 75.00, 43.000, 10.000, "Yes"]]'::jsonb,
  'Products: no cost');
select is(pg_temp.lines('Attendance') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(today), 'Test Store', 'Sales', '7:52 AM', '6:02 PM', 'Whole day', 1.0, 20, 0, 2),
    jsonb_build_array(pg_temp.day(today), 'Market branch', 'Clerk', '7:52 AM', '', 'In', '', 0, '', '')), true, 'Attendance: each with their own store') from t;
select is(pg_temp.lines('Days worked') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(month), 'Test Store', 'Sales', 1.0, 1, 0, 0, 1, 20, 0, 0, 0, 2, 0, 0, 0),
    jsonb_build_array(pg_temp.day(month), 'Market branch', 'Clerk', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)), true, 'Days worked: an open day counts once it is closed') from t;

select is(pg_temp.lines('By seller') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(today), 'Sales', 2, 225.00), jsonb_build_array(pg_temp.day(today), 'Special', 1, 104.00)), true, 'By seller') from t;
select is(pg_temp.lines('By payment') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(today), 'Cash', 2, 225.00), jsonb_build_array(pg_temp.day(today), 'Utang', 1, 104.00)), true, 'By payment') from t;

-- The same numbers as the Admin's report.
update public.branches set features = features || '{"reports": true}' where id = 'tmain';
create function pg_temp.report(p_from date, p_to date) returns jsonb language plpgsql as $$
declare v jsonb;
begin perform tests.as('owner'); v := public.owner_report(p_from, p_to); perform tests.as_admin(); return v; end $$;
create function pg_temp.summary(p_column int) returns jsonb language sql as
  $$ select jsonb_object_agg(x ->> 0, x -> p_column) from jsonb_array_elements(pg_temp.lines('Summary')) x $$;
-- sheet-sync shows these two as whole numbers by their line (the headings are line 1).
select is((select jsonb_object_agg(r.cells ->> 0, r.row_no) from private.sheet_rows r
  join private.sheet_files f on f.id = r.file_id and f.branch_id = 'tmain' and f.year = (select year from t)
  where r.tab = 1 and r.cells ->> 0 in ('Number of sales', 'Sale lines without a cost')),
  '{"Number of sales": 4, "Sale lines without a cost": 13}'::jsonb, 'the two counts keep their lines');
select is(pg_temp.summary(c.col) - 'Day', jsonb_build_object(
    'Net sales', r.r #> '{totals,net}', 'Number of sales', r.r #> '{totals,count}', 'Sales', r.r #> '{totals,sales}',
    'Discounts', r.r #> '{totals,discounts}', 'Refunds', r.r #> '{totals,refunds}',
    'Cash', coalesce((select m -> 'amount' from jsonb_array_elements(r.r -> 'byMethod') m where m ->> 'method' = 'cash'), '0'),
    'GCash', 0, 'Maya', 0,
    'Utang', coalesce((select m -> 'amount' from jsonb_array_elements(r.r -> 'byMethod') m where m ->> 'method' = 'credit'), '0'),
    'Gross profit', r.r #> '{profit,gross}', 'Sale lines without a cost', r.r #> '{profit,linesWithoutCost}'), c.what || ' is what Reports says')
from t, lateral (values (1, today, 'Today'), (2, month, 'This month')) as c (col, since, what), lateral (select pg_temp.report(c.since, today) as r) r;

-- The days' tabs, next to the same day in Reports.
create function pg_temp.today_of(p_tab text) returns jsonb language sql as $$
  select jsonb_agg(x - 0 order by x ->> 1) from t, jsonb_array_elements(pg_temp.lines(p_tab)) x where x -> 0 = to_jsonb(pg_temp.day(today));
$$;
select is(pg_temp.today_of('By seller'), (select jsonb_agg(jsonb_build_array(x -> 'name', x -> 'count', x -> 'sales') order by x ->> 'name') from jsonb_array_elements(r -> 'byPerson') x),
  'By seller is what Reports says') from t, lateral (select pg_temp.report(today, today) as r) r;
select is(pg_temp.today_of('By payment'), (select jsonb_agg(jsonb_build_array(private.sheet_method(x ->> 'method'), x -> 'count', x -> 'amount') order by private.sheet_method(x ->> 'method'))
  from jsonb_array_elements(r -> 'byMethod') x), 'By payment is what Reports says') from t, lateral (select pg_temp.report(today, today) as r) r;
select is(pg_temp.today_of('Items cost'), (select jsonb_agg(jsonb_build_array(x -> 'name', x -> 'unit', x -> 'qty', x -> 'amount', coalesce(nullif(x -> 'cost', 'null'), '""')) order by x ->> 'name')
  from jsonb_array_elements(r -> 'items') x), 'Items cost is what Reports says') from t, lateral (select pg_temp.report(today, today) as r) r;

-- ---- The private file ----------------------------------------------------------------------------------
create function pg_temp.profit() returns jsonb language sql as $$
  select jsonb_build_array(pg_temp.day(today), p -> 'goods', p -> 'cost', p -> 'returnedRefunds', p -> 'returnedCost', p -> 'gross', p -> 'linesWithoutCost')
  from t, lateral (select pg_temp.report(today, today) -> 'profit' as p) r;
$$;
select is(pg_temp.lines('Profit') -> -1, pg_temp.profit(), 'Profit: every part, as in Reports');
select is(pg_temp.profit(), jsonb_build_array(pg_temp.day(today), 329, 180, 0, 0, 149, 1), 'which are these') from t;
select is(pg_temp.lines('Items cost') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(today), 'Cola', 'bottle', 3, 225, 180), jsonb_build_array(pg_temp.day(today), '=Chips', 'pack', 4, 104, '')), true,
  'Items cost: empty when one of its lines has no cost') from t;
select is(pg_temp.lines('Attendance pay') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(today), 'Test Store', 'Sales', 'Minutes (priced in payroll)', 0, 'Changed by the Admin; Location not read', 'Forgot his phone'),
    jsonb_build_array(pg_temp.day(today), 'Market branch', 'Clerk', 'Flat amount', '', 'Location not verified: 1,230 m away, accuracy 40 m', '')), true,
  'Attendance pay: rule, flags and reason; no deduction until the day is closed') from t;
-- 543.21 less 543.21 / 480 x 20 = 22.63.
select is(pg_temp.lines('Month pay') @> jsonb_build_array(
    jsonb_build_array(pg_temp.day(month), 'Test Store', 'Sales', 1, 0, 20, 520.58),
    jsonb_build_array(pg_temp.day(month), 'Market branch', 'Clerk', 1, 0, 0, '')), true, 'Month pay: empty without a daily rate, never 0') from t;
select is(pg_temp.lines('Drawer details') @> jsonb_build_array(jsonb_build_array(pg_temp.day(today), private.sheet_time(now()), 'Opened', '', 'Sales', 1000)), true, 'Drawer details: the opening') from t;
select is(pg_temp.lines('Utang'), '[["Aling Secret", "09170000000", 1000.00, 104.00, 104.00, 0, 0, 0]]'::jsonb, 'Utang: who owes now, by age');
select is(pg_temp.lines('Payroll'), jsonb_build_array(jsonb_build_array('Market branch', pg_temp.day(today), pg_temp.day(today), 'Clerk', 612.55, 2.0,
  1225.10, 0.00, 0.00, 200.00, 1025.10, '', '', '', 'Finished')), 'Payroll: with the store') from t;
select is(pg_temp.lines('Costs'), '[["00123", "Cola", 75.00, 61.1234]]'::jsonb, 'Costs');

-- ---- What must never be in the store file --------------------------------------------------------------
select is((select count(*) from private.sheet_rows r join private.sheet_layout() l using (tab)
  where l.kind = 'store' and r.cells::text ~ 'Aling|0917|61\.12|612\.55|1025\.10|543\.21|520\.58|22\.63|180\.00|Forgot|verified|Flat|Minutes'), 0::bigint,
  'no customer, phone, cost, rate, pay, late deduction or reason in the store file');
select is((select count(*) from private.sheet_layout() l, jsonb_array_elements(l.columns) c where l.kind = 'store'
  and c ->> 0 ~* 'cost|customer|phone|rate|deduct|pay before|gross|flag|reason|reference'), 0::bigint, 'nor a column for one');
select is((select count(*) from private.sheet_rows r, jsonb_array_elements(r.cells) c where jsonb_typeof(c) not in ('string', 'number')), 0::bigint,
  'every cell is text or a number: Google skips an empty null and would keep the old value');
select is((select count(*) from private.sheet_rows r join private.sheet_layout() l using (tab) where jsonb_array_length(r.cells) <> jsonb_array_length(l.columns)), 0::bigint,
  'every row is as wide as its tab');

-- ---- Sending: once, and only what changed --------------------------------------------------------------
select is((select count(distinct (file_id, tab, row_no)) = count(*) and min(row_no) = 2 from private.sheet_rows), true, 'each row has its own line, under the titles');
create temp table first_lines as select file_id, tab, day, row_key, row_no from private.sheet_rows;
select is(jsonb_array_length(public.sheet_batch(pg_temp.file(), 'store', 3)), 3, 'a batch is as big as asked');
select is((select count(*) from jsonb_array_elements(public.sheet_batch(pg_temp.file(), 'store', 5000)) x join private.sheet_layout() l on l.tab = (x ->> 'tab')::int where l.kind <> 'store'),
  0::bigint, 'the store file never gets a private row');
select pg_temp.send();
select is(pg_temp.waiting(), 0::bigint, 'taken: nothing waits');
select private.sheet_refresh();
select is(pg_temp.waiting(), 0::bigint, 'nothing changed: nothing is sent again');

-- A voided sale keeps its line.
update public.sales set status = 'voided', voided_at = now(), voided_by = tests.uid('owner'), voided_by_name = 'Owner', void_reason = 'Wrong'
where id = '00000000-0000-4000-8000-0000000f0003';
select private.sheet_refresh();
select is(pg_temp.lines('Sales'), jsonb_build_array(jsonb_build_array('S1-20270101-S1S1-3', pg_temp.day(today), '10:31 AM', 'Sales', 'Cash', 75.00, 0, 'Voided')),
  'only that sale goes again, with its status') from t;
select is(pg_temp.lines('By day'), jsonb_build_array(jsonb_build_array(pg_temp.day(today), 2, 254.00, 0, 254.00)), 'and its day') from t;
select is((select line from pg_temp.drawer() where line like 'Voided%'), 'Voided S1-20270101-S1S1-3 | Sales · ₱75.00 cash back · Reason: Wrong | Owner | -75.00', 'and the drawer');
select is((select count(*) from private.sheet_rows r join first_lines o using (file_id, tab, day, row_key) where o.row_no <> r.row_no), 0::bigint, 'no row ever changes its line');

-- The answer comes late: the row changed again meanwhile, so it still waits.
create temp table slow as select jsonb_agg(x - 'cells') as rows from jsonb_array_elements(public.sheet_batch(pg_temp.file(), 'store', 5000)) x;
insert into public.returns (branch_id, sale_id, items, refund_amount, refund_method, cash_refund, session_id, reason, device_tag, created_by, created_by_name)
values ('tmain', '00000000-0000-4000-8000-0000000f0001', '[{"lineNo": 1, "name": "Cola", "unit": "bottle", "refund": 75, "qty": 1, "unitCost": 60, "condition": "stock"}]', 75, 'cash', 75,
  '00000000-0000-4000-8000-0000000000e1', 'Changed mind', 'S1S1', tests.uid('sales'), 'Sales');
select private.sheet_refresh();
select public.sheet_sent(pg_temp.file(), (select rows from slow));
select is(pg_temp.lines('By day'), jsonb_build_array(jsonb_build_array(pg_temp.day(today), 2, 254.00, 75.00, 179.00)), 'a row that changed while it was sent waits again') from t;
select is(pg_temp.lines('Sales') -> 0 -> 7, '"Part returned"'::jsonb, 'a sale partly returned');
select is((select line from pg_temp.drawer() where line like 'Return%'),
  'Return S1-20270101-S1S1-1 | Cola × 1 back to stock · ₱75.00 cash from the drawer · Reason: Changed mind | Sales | -75.00', 'the drawer says what came back');
select is((select line from pg_temp.drawer() where line like 'Cash refunds%'), 'Cash refunds | Out of the drawer |  | -75.00', 'and how much cash went out');
select is(pg_temp.summary(1) -> 'Net sales', '179.00'::jsonb, 'the refund is off the net sales');
select is(pg_temp.lines('Profit') -> 0, pg_temp.profit(), 'Profit after a return, as in Reports');
select is(pg_temp.profit(), jsonb_build_array(pg_temp.day(today), 254, 120, 75, 60, 119, 1), 'which are these') from t;
select pg_temp.send();

-- The drawer: the amounts come with the count and go with a reopen.
update public.drawer_sessions set status = 'closed', closed_at = now(), closed_by = tests.uid('sales'), closed_by_name = 'Sales', counted_cash = 1055, expected_cash = 1075, over_short = -20;
select private.sheet_refresh();
select is(pg_temp.lines('Cash drawer') -> 0, jsonb_build_array(pg_temp.day(today), 1000.00, 1075.00, 1055.00, -20.00, 'Counted'), 'a counted drawer') from t;
select pg_temp.send();
update public.drawer_sessions set status = 'open', closed_at = null, closed_by = null, closed_by_name = null, counted_cash = null, expected_cash = null, over_short = null;
select private.sheet_refresh();
select is(pg_temp.lines('Cash drawer') -> 0, jsonb_build_array(pg_temp.day(today), 1000.00, '', '', '', 'Open'), 'a reopened one is empty again') from t;
select pg_temp.send();

-- Every line of the drawer's own report, by what it is called.
insert into public.drawer_entries (branch_id, session_id, type, amount, reason, note, user_id, user_name) values
  ('tmain', '00000000-0000-4000-8000-0000000000e1', 'cash_out', 120.5, 'expense', 'Ice', tests.uid('sales'), 'Sales'),
  ('tmain', '00000000-0000-4000-8000-0000000000e1', 'cash_in', 200, 'change_fund', null, tests.uid('sales'), 'Sales');
update public.drawer_sessions set opening_counts = '{"500": 1, "100": 5, "20": 0}', opening_reason = 'New float';
update public.sales set flags = array['late', 'stock_negative'] where id = '00000000-0000-4000-8000-0000000f0001';
insert into public.credit_ledger (branch_id, customer_id, type, amount, balance_after, method, reference, cash_amount, session_id, user_id, user_name, device_tag) values
  ('tmain', '00000000-0000-4000-8000-0000000000d1', 'payment', -50, 54, 'cash', null, 50, '00000000-0000-4000-8000-0000000000e1', tests.uid('sales'), 'Sales', 'S1S1'),
  ('tmain', '00000000-0000-4000-8000-0000000000d1', 'payment', -60, -6, 'gcash', 'GC777', null, null, tests.uid('owner'), 'Owner', 'S1S1'),
  ('tmain', '00000000-0000-4000-8000-0000000000d1', 'refund', 6, 0, 'cash', null, 6, '00000000-0000-4000-8000-0000000000e1', tests.uid('owner'), 'Owner', 'S1S1');
insert into public.returns (branch_id, sale_id, items, refund_amount, refund_method, refund_reference, defective, reason, device_tag, created_by, created_by_name)
values ('tmain', '00000000-0000-4000-8000-0000000f0002', '[{"lineNo": 1, "name": "Rice", "unit": "kg", "refund": 26, "qty": 1.250, "unitCost": 20.01, "condition": "damaged"}]', 26, 'gcash', 'GC888', true,
  'Torn bag', 'S1S1', tests.uid('owner'), 'Owner');
insert into public.sale_corrections (branch_id, sale_id, new_sale_id, session_id, total_before, total_after, cash_change, ewallet_changes, items, reason, created_by, created_by_name, credit_change, customer_after)
values ('tmain', '00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-0000000f0004', '00000000-0000-4000-8000-0000000000e1', 150, 225, 45, '[{"method": "gcash", "amount": -20, "reference": "GC999"}]',
  '[{"name": "Cola", "unit": "bottle", "from": 2, "to": 3}]', 'Wrong count', tests.uid('owner'), 'Owner', 50, 'Aling Secret');
insert into public.audit_logs (branch_id, action, actor_id, target_type, target_id, after, reason, created_at) values
  ('tmain', 'drawer.close', tests.uid('sales'), 'drawer', '00000000-0000-4000-8000-0000000000e1', '{"counted": 1055, "overShort": -20, "waitingCash": 0}', 'Tired', now() - interval '1 second'),
  ('tmain', 'drawer.reopen', tests.uid('owner'), 'drawer', '00000000-0000-4000-8000-0000000000e1', null, 'Count again', now());
select private.sheet_refresh();
select results_eq('select line from pg_temp.drawer() order by line collate "C"', $$select line from (values
  ('Opened | Counted ₱500 × 1, ₱100 × 5 · New float | Sales | 1000.00'),
  ('Cash out | Expense · Ice | Sales | -120.50'),
  ('Cash in | Change fund | Sales | 200.00'),
  ('Closed | Tired | Sales | '),
  ('Reopened | Reason: Count again | Owner | '),
  ('Check S1-20270101-S1S1-1 | Sales · Late: made on an earlier day, Stock went below zero |  | 150.00'),
  ('Utang paid by Aling Secret | cash, into the drawer | Sales | 50.00'),
  ('Utang paid by Aling Secret | GCash · ref GC777 | Owner | 60.00'),
  ('Utang money given back to Aling Secret | cash, out of the drawer | Owner | -6.00'),
  ('Return S1-20270101-S1S1-2 | Rice × 1.25 kg damaged · ₱26.00 GCash, ref GC888 · defective · Reason: Torn bag | Owner | -26.00'),
  ('Damaged Rice | 1.25 kg from S1-20270101-S1S1-2, written off at cost |  | -25.01'),
  ('GCash refunds | Sent back by the Admin; GCash kept −₱46.00 |  | -26.00'),
  ('Cash from corrections | Into the drawer |  | 45.00'),
  ('Corrected S1-20270101-S1S1-1 | Sales · ₱150.00 → ₱225.00 · Cola 2 → 3 · +₱45.00 cash · −₱20.00 GCash, ref GC999 · +₱50.00 utang (Aling Secret) · Reason: Wrong count | Owner | 75.00')
  ) x (line) order by line collate "C"$$, 'Drawer details: every line; while the drawer is open no count and no result');
select pg_temp.send();
update public.drawer_sessions set status = 'closed', closed_at = now(), closed_by = tests.uid('sales'), closed_by_name = 'Sales', counted_cash = 1055, expected_cash = 1075, over_short = -20;
select private.sheet_refresh();
select results_eq('select line from pg_temp.drawer()', $$values ('Closed | Short ₱20.00 · Tired | Sales | 1055')$$, 'counted: the amount and the result come with it');
delete from public.audit_logs where action = 'drawer.reopen' or action = 'drawer.close';
update public.drawer_sessions set status = 'not_counted', closed_by_name = 'Special', counted_cash = null, expected_cash = null, over_short = null;
select private.sheet_refresh();
select is((select count(*) from pg_temp.drawer() where line like 'Not counted | Closed when Special opened % drawer |%'), 1::bigint, 'a drawer nobody counted');
update public.drawer_sessions set status = 'open', closed_at = null, closed_by = null, closed_by_name = null;
update public.branches set features = features || '{"payroll": false}' where id = 'tmain';
select private.sheet_refresh();
select is((select x -> 6 from jsonb_array_elements(pg_temp.lines('Month pay')) x where x ->> 2 = 'Sales'), '""'::jsonb, 'with Payroll off the pay is empty');
select pg_temp.send();

-- A reopened pay run says so; the lists of now lose what is gone.
update public.payroll_runs set status = 'draft', finalized_at = null, finalized_by = null, reopened_at = now();
update public.customers set balance = 0;
select private.sheet_refresh();
select is(pg_temp.lines('Payroll') -> 0 -> 14, '"Reopened"'::jsonb, 'a reopened pay run updates its row');
select is(pg_temp.lines('Utang'), '[["", "", "", "", "", "", "", ""]]'::jsonb, 'who owes nothing is gone from Utang');
select pg_temp.send();
delete from public.payroll_runs;
select private.sheet_refresh();
select is(pg_temp.lines('Payroll') -> 0 ->> 3, '', 'and a deleted one is emptied');
select pg_temp.send();
select private.sheet_refresh();
select is(pg_temp.waiting(), 0::bigint, 'an emptied row is sent once');

-- A late offline sale of another day is found by the time it arrived; an old day is checked again each day.
select pg_temp.sale('0005', 1, '12:00', 'sales', 'cash', 1, 'a001', 75, 60);
select private.sheet_refresh();
select is((select count(*) from private.sheet_rows r join private.sheet_layout() l using (tab) where l.name = 'Sales' and r.cells ->> 0 = 'S1-20270101-S1S1-5'), 1::bigint,
  'a sale that arrived late is added to its own day');
select pg_temp.send();
update public.products set name = 'Cola 1.5 L' where sku = '00123';
update private.sheet_files set checked_on = checked_on - 1;
select pg_temp.fill();
select is((select count(*) > 0 and bool_and(r.cells ->> 1 = 'Cola 1.5 L') from private.sheet_rows r join private.sheet_layout() l using (tab) where l.name = 'Items sold'), true,
  'the daily check finds what no time shows, like a new name');
select pg_temp.send();

-- ---- Years ---------------------------------------------------------------------------------------------
-- New files for the same year start from the top.
select private.sheet_connect('tmain', year, 'NEWSTORE-file_0000000000', 'NEWPRIVATE-file_00000000') from t;
select is((select count(*) from private.sheet_rows r join private.sheet_files f on f.id = r.file_id, t where f.year = t.year), 0::bigint, 'another file gets everything again');
update private.sheet_files set seen_at = now() - interval '3 hours';
create function pg_temp.first_fill() returns void language plpgsql as $$
begin
  while exists (select 1 from private.sheet_files f, t where f.year = t.year and f.checked_on is null) loop perform private.sheet_refresh(); end loop;
end $$;
select pg_temp.first_fill();
select is((select f.seen_at from private.sheet_files f, t where f.year = t.year), now() - interval '3 hours',
  'after the first fill it looks back to when it began, so nothing that changed meanwhile is missed');
select private.sheet_refresh();
select is((select f.seen_at from private.sheet_files f, t where f.year = t.year), now(), 'then from one time to the next');
select is(pg_temp.lines('Sales') -> -1 ->> 0, 'S1-20270101-S1S1-3', 'in the order of the days');
-- Last year's file follows late changes until March, then its list goes.
select private.sheet_refresh(make_date(year, 4, 1)) from t;
select is((select count(*) from private.sheet_rows r join private.sheet_files f on f.id = r.file_id, t where f.year < t.year), 0::bigint, 'from April last year takes no space');

-- ---- The timer and its ticket ----------------------------------------------------------------------------
select is((select count(*) from cron.job where jobname = 'sheet'), 0::bigint, 'no timer until it is started');
select is(pg_temp.try(format('select private.sheet_start(%L)', u)), 'invalid_input', 'not the address of a project: ' || u)
from unnest(array['https://evil.example', 'http://abcdefghijklmnopqrst.supabase.co', 'https://abcdefghijklmnopqrst.supabase.co.evil.example', '']) u;
select is(pg_temp.try($$select private.sheet_start('https://abcdefghijklmnopqrst.supabase.co/')$$), 'ok', 'started');
select is((select schedule || ' ' || command from cron.job where jobname = 'sheet'), '*/5 * * * * select private.sheet_tick()', 'every 5 minutes');
-- What Google has: the last line of every month, and of a tab without months.
select pg_temp.send();
create temp table had as select l.name, jsonb_agg(distinct x.top order by x.top) as lines
from private.sheet_layout() l join (
  select r.tab, max(r.row_no) as top from private.sheet_rows r where r.file_id = pg_temp.file() group by r.tab, r.row_no / 1000000
) x using (tab) group by l.name;
select private.sheet_tick();
create temp table call as select url, convert_from(body, 'utf8')::jsonb as body, headers from net.http_request_queue;
select is((select url from call), 'https://abcdefghijklmnopqrst.supabase.co/functions/v1/sheet-sync', 'one call, to the server function');
select is((select (select string_agg(k, ' ') from jsonb_object_keys(body) k) || ' ' || (headers ? 'Authorization')::text from call), 'ticket false', 'with a ticket and no key');
select is((select encode(ticket, 'hex') = body ->> 'ticket' from private.sheet_timer, call), false, 'the database keeps only its hash');
select is(public.sheet_claim('wrong'), null, 'a wrong ticket is refused');
create temp table claimed as select public.sheet_claim(body ->> 'ticket') as j from call;
select is((select jsonb_agg(x ->> 'kind') from claimed, jsonb_array_elements(j) x where (x ->> 'file')::int = pg_temp.file()), '["store", "private"]'::jsonb, 'the ticket says what to do');
select is((select count(*) from claimed, jsonb_array_elements(j) x, jsonb_array_elements(x -> 'tabs') z left join had h on h.name = z ->> 'name'
  where (x ->> 'file')::int = pg_temp.file() and z -> 'lines' <> coalesce(h.lines, '[]')), 0::bigint, 'with the last line Google has of each month');
select is((select jsonb_array_length(x -> 'tabs') from claimed, jsonb_array_elements(j) x where (x ->> 'file')::int = pg_temp.file() and x ->> 'kind' = 'private'), 8, 'with the tabs of that file');
select is((select x -> 'month' from claimed, jsonb_array_elements(j) x where (x ->> 'file')::int = pg_temp.file() and x ->> 'kind' = 'store'),
  to_jsonb(extract(month from private.manila_today())::int), 'with the month that stays open');
select is((select string_agg(z ->> 'name', ', ') from claimed, jsonb_array_elements(j) x, jsonb_array_elements(x -> 'tabs') z
  where (x ->> 'file')::int = pg_temp.file() and (z ->> 'months')::boolean), 'By seller, By payment, Items sold, Sales, Attendance, Items cost, Drawer details, Attendance pay', 'and the lists kept by month');
select is((select public.sheet_claim(body ->> 'ticket') from call), null, 'and works once');
select private.sheet_tick();
update private.sheet_timer set ticket_until = now() - interval '1 second';
select is((select public.sheet_claim(convert_from(body, 'utf8')::jsonb ->> 'ticket') from net.http_request_queue order by id desc limit 1), null, 'an old ticket is refused');

select public.sheet_report(pg_temp.file(), 'store');
select is((select good_at = now() and problem is null from private.sheet_health where file_id = pg_temp.file() and kind = 'store'), true, 'in order');
update private.sheet_health set good_at = now() - interval '2 hours';
select public.sheet_report(pg_temp.file(), 'store', 'tab_renamed');
select is((select good_at = now() - interval '2 hours' and problem = 'tab_renamed' from private.sheet_health where file_id = pg_temp.file() and kind = 'store'), true,
  'a problem keeps the time it last went well');
select is((select problem from private.sheet_health where file_id = pg_temp.file() and kind = 'private'), null, 'and is of one file only');
select private.sheet_stop();
select is((select count(*) from cron.job where jobname = 'sheet'), 0::bigint, 'stopped by hand');

-- Google shows the tabs in this order.
select is((select jsonb_agg(z ->> 'name') from claimed, jsonb_array_elements(j) x, jsonb_array_elements(x -> 'tabs') z where (x ->> 'file')::int = pg_temp.file() and x ->> 'kind' = 'private'),
  '["Profit", "Items cost", "Drawer details", "Utang", "Payroll", "Month pay", "Attendance pay", "Costs"]'::jsonb, 'the tabs in their order');

-- ---- Who may call it -----------------------------------------------------------------------------------
select is(tests.run(caller, f), '42501', caller || ' cannot call ' || f)
from unnest(tests.everyone()) as caller,
  unnest(array[$$select public.sheet_batch(1, 'store', 1)$$, $$select public.sheet_sent(1, '[]')$$, $$select public.sheet_claim('x')$$, $$select public.sheet_report(1, 'store')$$, $$select public.sheet_ready(1, 'store')$$,
    'select private.sheet_tick()', $$select private.sheet_start('https://abcdefghijklmnopqrst.supabase.co')$$, 'select * from private.sheet_health', 'select * from private.sheet_timer', 'select * from cron.job', 'select * from private.sheet_rows', 'select * from private.sheet_files',
    'select private.sheet_refresh()', $$select private.sheet_connect('tmain', 2027, 'a', 'b')$$]) as f;
select is(tests.run('service', f), want, 'the server function: ' || f)
from (values ($$select public.sheet_batch(1, 'store', 1)$$, 'ok 1'), ($$select public.sheet_sent(1, '[]')$$, 'ok 1'), ('select private.sheet_tick()', '42501'), ('select * from private.sheet_timer', '42501'), ('select * from private.sheet_rows', '42501'),
  ($$select private.sheet_connect('tmain', 2027, 'a', 'b')$$, '42501')) as x (f, want);

select * from finish();
rollback;
