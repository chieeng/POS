-- The Owner's Cash drawer screen (SRS SHIFT-04): drawer_sale_list gives one drawer's sales and
-- returns, newest first and in pages; a flagged sale of drawer_sales says how far below the
-- store's price it was.
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values
  ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips Classic', '00000000-0000-4000-8000-0000000000c1', 'pack', 45, 40, true),
  ('00000000-0000-4000-8000-0000000000a2', 'tmain', 'CO-15', 'Cola 1.5 L', '00000000-0000-4000-8000-0000000000c1', 'pc', 75, 40, true),
  ('00000000-0000-4000-8000-0000000000a3', 'tmain', 'RI-01', 'Rice', '00000000-0000-4000-8000-0000000000c1', 'kg', 50, 40, true),
  ('00000000-0000-4000-8000-0000000000a4', 'tmain', 'SO-01', 'Soap', '00000000-0000-4000-8000-0000000000c1', 'pc', 20, 40, true);

select is(tests.run('sales', $$select public.open_drawer('{"1": 1000}', null, 'A1B2')$$), 'ok 1', 'today''s drawer opens');
create function pg_temp.drawer() returns uuid language sql as $$
  select id from public.drawer_sessions where branch_id = 'tmain' and business_date = private.manila_today();
$$;
create function pg_temp.sid(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000009' || lpad(p_n::text, 2, '0'))::uuid;
$$;
-- A sale of p_packs chips by Sales, p_ago minutes ago, paid p_cash cash and p_gcash GCash.
create function pg_temp.sale(p_n int, p_packs int, p_cash numeric, p_gcash numeric, p_ago int, p_drawer uuid default pg_temp.drawer())
returns void language sql as $$
  insert into public.sales (id, branch_id, receipt_no, session_id, salesperson_id, salesperson_name, device_tag, subtotal, total, created_at)
  values (pg_temp.sid(p_n), 'tmain', 'S1-20261230-A1B2-' || p_n, p_drawer, tests.uid('sales'), 'Sales', 'A1B2',
    p_packs * 45, p_packs * 45, now() - p_ago * interval '1 minute');
  insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, unit_cost, line_total)
  values (pg_temp.sid(p_n), 1, '00000000-0000-4000-8000-0000000000a1', 'Chips Classic', 'CK-12', 'pack', p_packs, 45, 30, p_packs * 45);
  insert into public.sale_payments (sale_id, line_no, branch_id, method, amount, reference)
  select pg_temp.sid(p_n), 1, 'tmain', 'cash', p_cash, null where p_cash > 0
  union all
  select pg_temp.sid(p_n), 2, 'tmain', 'gcash', p_gcash, 'GC-' || p_n || '000' where p_gcash > 0;
$$;
create function pg_temp.list(p_args text default '') returns jsonb language plpgsql as $$
declare
  v jsonb;
  v_id uuid := pg_temp.drawer();
begin
  perform tests.as('owner');
  execute format('select public.drawer_sale_list(%L%s)', v_id, p_args) into v;
  perform tests.as_admin();
  return v;
end;
$$;
create function pg_temp.report() returns jsonb language plpgsql as $$
declare
  v jsonb;
  v_id uuid := pg_temp.drawer();
begin
  perform tests.as('owner');
  v := public.drawer_sales(v_id);
  perform tests.as_admin();
  return v;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;

select is(pg_temp.list(), '{"rows": [], "hasMore": false}'::jsonb, 'a new drawer has an empty list');

-- Who may read it.
select is(tests.run('sales', format('select public.drawer_sale_list(%L)', pg_temp.drawer())), '42501', 'Sales is refused');
select is(tests.run('special', format('select public.drawer_sale_list(%L)', pg_temp.drawer())), '42501', 'Special Sales is refused');
select is(tests.run('other_owner', format('select public.drawer_sale_list(%L)', pg_temp.drawer())), 'P0002', 'another store''s Owner finds nothing');
select is(tests.run('owner', $$select public.drawer_sale_list('00000000-0000-4000-8000-000000000999')$$), 'P0002', 'an unknown drawer is not found');
select is(has_function_privilege('anon', 'public.drawer_sale_list(uuid, timestamptz, uuid, integer)', 'execute'), false, 'nor signed out');

select pg_temp.sale(1, 1, 45, 0, 50);
select pg_temp.sale(2, 2, 45, 45, 40);
select pg_temp.sale(3, 3, 135, 0, 30);
select pg_temp.sale(4, 1, 45, 0, 20, null);

select is(
  pg_temp.list() -> 'rows' -> 1,
  jsonb_build_object('kind', 'sale', 'id', pg_temp.sid(2), 'saleId', pg_temp.sid(2),
    'at', now() - interval '40 minutes', 'salesperson', 'Sales', 'total', 90.00, 'status', 'completed',
    'methods', '["cash", "gcash"]'::jsonb, 'lines', 1,
    'items', '[{"name": "Chips Classic", "unit": "pack", "qty": 2}]'::jsonb),
  'a sale has who, when, the items, the total and both payment methods');
select is(
  (select jsonb_agg(x -> 'saleId' order by n) from jsonb_array_elements(pg_temp.list() -> 'rows') with ordinality t(x, n)),
  jsonb_build_array(pg_temp.sid(3), pg_temp.sid(2), pg_temp.sid(1)),
  'newest first; a sale waiting for a drawer is not in this one');

-- The same product on two lines is one item; a long sale sends its first 3 and how many there are.
insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, line_total)
values
  (pg_temp.sid(1), 2, '00000000-0000-4000-8000-0000000000a2', 'Cola 1.5 L', 'CO-15', 'pc', 1, 75, 75),
  (pg_temp.sid(1), 3, '00000000-0000-4000-8000-0000000000a1', 'Chips Classic', 'CK-12', 'pack', 2, 45, 90),
  (pg_temp.sid(1), 4, '00000000-0000-4000-8000-0000000000a3', 'Rice', 'RI-01', 'kg', 1.25, 50, 62.5),
  (pg_temp.sid(1), 5, '00000000-0000-4000-8000-0000000000a4', 'Soap', 'SO-01', 'pc', 1, 20, 20);
select is(
  (pg_temp.list() -> 'rows' -> 2) - 'id' - 'saleId' - 'at' - 'salesperson' - 'total' - 'methods',
  '{"kind": "sale", "status": "completed", "lines": 4, "items": [
    {"name": "Chips Classic", "unit": "pack", "qty": 3},
    {"name": "Cola 1.5 L", "unit": "pc", "qty": 1},
    {"name": "Rice", "unit": "kg", "qty": 1.25}]}'::jsonb,
  'items in the order rung up, a product once, the first 3 of 4');

-- A void stays in the list; a return is a row of its own.
select is(tests.run('owner', format('select public.void_sale(%L, %L, %L)', pg_temp.sid(2), 'Rang up twice', 'GCREF01')), 'ok 1', 'the Owner voids a sale');
select is(pg_temp.list() -> 'rows' -> 1 ->> 'status', 'voided', 'the voided sale is still listed, as voided');
select is(
  tests.run('owner', format($$select public.return_sale(%L, '[{"lineNo": 1, "qty": 2, "condition": "damaged"}]', 'cash', 'Spoiled')$$, pg_temp.sid(3))),
  'ok 1', 'and takes back 2 chips');
select is(
  (pg_temp.list() -> 'rows' -> 0) - 'id' - 'at',
  jsonb_build_object('kind', 'return', 'saleId', pg_temp.sid(3), 'salesperson', 'Sales', 'total', 90.00,
    'status', 'returned', 'methods', '["cash"]'::jsonb, 'lines', 1,
    'items', '[{"name": "Chips Classic", "unit": "pack", "qty": 2}]'::jsonb),
  'the return is its own row, at the time it was made, and opens its sale');

-- A GCash return has no drawer: it is on its day's list, as on the report.
select pg_temp.sale(5, 1, 0, 45, 60);
select is(
  tests.run('owner', format($$select public.return_sale(%L, '[{"lineNo": 1, "qty": 1, "condition": "stock"}]', 'gcash', 'Wrong item', false, 'GCBACK1')$$, pg_temp.sid(5))),
  'ok 1', 'a GCash return is made');
create function pg_temp.count_of(p_kind text) returns int language sql as $$
  select count(*)::int from jsonb_array_elements(pg_temp.list() -> 'rows') x where x ->> 'kind' = p_kind;
$$;
select is(pg_temp.count_of('return'), 2, 'the GCash return of the day is listed');
select is(pg_temp.count_of('return'),
  jsonb_array_length(pg_temp.report() -> 'returns'), 'the same returns as the report');
update public.returns set created_at = now() - interval '1 day' where refund_method = 'gcash';
select is(pg_temp.count_of('return'), 1, 'one of another day is not');

-- A corrected sale is stored twice (the original and its corrected copy) and listed once.
insert into public.sales (id, branch_id, receipt_no, session_id, salesperson_id, salesperson_name, device_tag, subtotal, total, created_at, correction_of)
values (pg_temp.sid(6), 'tmain', 'S1-20261230-A1B2-1-C', pg_temp.drawer(), tests.uid('sales'), 'Sales', 'A1B2', 90, 90, now(), pg_temp.sid(1));
update public.sales set status = 'corrected' where id = pg_temp.sid(1);
select is(
  (select jsonb_agg(jsonb_build_array(x -> 'saleId', x -> 'status', x -> 'total')) from jsonb_array_elements(pg_temp.list() -> 'rows') x
   where x ->> 'saleId' in (pg_temp.sid(1)::text, pg_temp.sid(6)::text)),
  jsonb_build_array(jsonb_build_array(pg_temp.sid(1), 'corrected', 45.00)),
  'a corrected sale is one row, at the total "Sold" counts');

-- The rows add up to the report's total.
select is(
  (select sum((x ->> 'total')::numeric) from jsonb_array_elements(pg_temp.list() -> 'rows') x
   where x ->> 'kind' = 'sale' and x ->> 'status' <> 'voided'),
  (pg_temp.report() ->> 'total')::numeric,
  'the sales in the list add up to "Sold" on the report');

-- Pages: also when sales share the same moment.
update public.sales set created_at = now() - interval '30 minutes' where session_id = pg_temp.drawer() and correction_of is null;
create function pg_temp.walk(p_limit int) returns jsonb language plpgsql as $$
declare
  v jsonb;
  v_all jsonb := '[]';
  v_args text := format(', null, null, %s', p_limit);
begin
  for i in 1..20 loop
    v := pg_temp.list(v_args);
    v_all := v_all || (v -> 'rows');
    exit when not (v -> 'hasMore')::boolean;
    v_args := format(', %L, %L, %s', v -> 'rows' -> -1 ->> 'at', v -> 'rows' -> -1 ->> 'id', p_limit);
  end loop;
  return v_all;
end;
$$;
select is(jsonb_array_length(pg_temp.list() -> 'rows'), 5, 'four sales and one return');
select is(pg_temp.walk(1), pg_temp.list() -> 'rows', 'one at a time gives every row once, in the same order');
select is(pg_temp.walk(2), pg_temp.list() -> 'rows', 'and two at a time');
select is(pg_temp.list(', null, null, 5') -> 'hasMore', 'false'::jsonb, 'a full last page has no more');
select is(pg_temp.list(', null, null, 4') -> 'hasMore', 'true'::jsonb, 'a page short of one has');
select is(jsonb_array_length(pg_temp.list(', null, null, 0') -> 'rows'), 1, 'a page is never empty by asking for 0');

-- How far a flagged sale was below the store's price (POS-14).
create function pg_temp.less(p_n int) returns jsonb language sql as $$
  select x -> 'less' from jsonb_array_elements(pg_temp.report() -> 'flagged') x
  where x ->> 'id' = pg_temp.sid(p_n)::text;
$$;
update public.sales set flags = '{price_changed}' where id = pg_temp.sid(3);
update public.sale_items set list_price = 46 where sale_id = pg_temp.sid(3);
update public.sales set flags = '{stock_negative}' where id = pg_temp.sid(5);
select is(pg_temp.less(3), '3.00'::jsonb, '3 chips at 45 instead of 46: 3.00 less');
update public.sale_items set list_price = 44 where sale_id = pg_temp.sid(3);
select is(pg_temp.less(3), '-3.00'::jsonb, 'above the store''s price it is below zero');
select is(pg_temp.less(5), 'null'::jsonb, 'another flag has no amount');

select * from finish();
rollback;
