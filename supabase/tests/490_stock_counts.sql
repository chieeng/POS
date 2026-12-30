-- Physical count (SRS INV-07; the owner's decisions of Dec 7, 2026): blind, whole units, online
-- only; the differences go to the Owner as one request and stock changes only when it is approved.
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name) values (tests.uid('cat'), 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active) values
  (tests.uid('chips'), 'tmain', 'CH', 'Chips', tests.uid('cat'), 'pack', 45, 20, true),
  (tests.uid('cola'), 'tmain', 'CO', 'Cola', tests.uid('cat'), 'bottle', 75, 12, true),
  (tests.uid('rice'), 'tmain', 'RI', 'Rice', tests.uid('cat'), 'kg', 60, 10.5, true),
  (tests.uid('old'), 'tmain', 'OL', 'Old', tests.uid('cat'), 'pc', 5, 3, false);
insert into public.product_costs (product_id, branch_id, cost_price)
  select id, 'tmain', 30 from public.products where sku in ('CH', 'CO') on conflict do nothing;

create function pg_temp.count_sql(p_lines jsonb, p_note text default 'Snack shelf') returns text language sql as $$
  select format('select public.submit_stock_count(%L, %L)', p_lines, p_note);
$$;
create function pg_temp.line(p_name text, p_counted numeric, p_age int default 0) returns jsonb language sql as $$
  select jsonb_build_object('productId', tests.uid(p_name), 'counted', p_counted, 'age', p_age);
$$;
create function pg_temp.stock(p_name text) returns numeric language sql as $$
  select stock_qty from public.products where id = tests.uid(p_name);
$$;
create function pg_temp.last_request() returns public.approval_requests language sql as $$
  select * from public.approval_requests where type = 'stock_count' and status = 'pending' order by created_at desc limit 1;
$$;

-- ---- The switch ----------------------------------------------------------------------------------
select is(tests.message('special', pg_temp.count_sql(jsonb_build_array(pg_temp.line('chips', 18)))), 'feature_off',
  'with the switch OFF no count is taken');
select is((select count(*) from public.stock_counts), 0::bigint, 'and nothing is written');
select is(tests.run('owner', $$select public.set_feature('physicalCount', true)$$), 'ok 1', 'the Owner turns it on');

-- ---- Who and what ----------------------------------------------------------------------------------
select is(tests.run(caller, pg_temp.count_sql(jsonb_build_array(pg_temp.line('chips', 18)))), '42501', caller || ' cannot count')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1', 'sales']) as caller;
select is(tests.message('special', pg_temp.count_sql(l)), m, 'refused: ' || why)
from (values
  ('[]'::jsonb, 'invalid_input', 'nothing counted'),
  ('{}'::jsonb, 'invalid_input', 'not a list'),
  (jsonb_build_array(pg_temp.line('chips', -1)), 'invalid_input', 'a count below zero'),
  (jsonb_build_array(pg_temp.line('chips', 1.5)), 'invalid_input', 'a part of a pack'),
  (jsonb_build_array(pg_temp.line('chips', 1), pg_temp.line('chips', 2)), 'invalid_input', 'the same product twice'),
  (jsonb_build_array(pg_temp.line('chips', 1, -5)), 'invalid_input', 'counted in the future'),
  (jsonb_build_array(pg_temp.line('chips', 1, 43201)), 'count_too_old', 'counted more than 12 hours ago'),
  (jsonb_build_array(pg_temp.line('rice', 10)), 'count_whole_units', 'a product sold by weight'),
  (jsonb_build_array(pg_temp.line('old', 3)), 'product_inactive', 'an inactive product'),
  (jsonb_build_array(pg_temp.line('nothing', 3)), 'not_found', 'a product that does not exist')
) as t (l, m, why);
select is(tests.message('other_owner', pg_temp.count_sql(jsonb_build_array(pg_temp.line('chips', 18)))), 'feature_off',
  'another store''s Owner cannot');

-- ---- A blind count ------------------------------------------------------------------------------------
-- Chips 20 on record, 18 counted: -2. Cola 12 on record, 12 counted: no difference.
select is(tests.run('special', pg_temp.count_sql(jsonb_build_array(pg_temp.line('chips', 18), pg_temp.line('cola', 12)))),
  'ok 1', 'Special Sales sends a count of two products');
select is((select row(target_type, before, after, reason, requested_by = tests.uid('special'))::text from pg_temp.last_request()),
  '(stock_count,{},"{""products"": 2}","Snack shelf",t)', 'one request, saying only how many products were counted');
select is(pg_temp.stock('chips'), 20::numeric, 'stock has not changed');
select is(tests.rows('special', 'select * from public.' || t), 0::bigint, 'whoever counted reads nothing of ' || t)
from unnest(array['stock_counts', 'stock_count_items']) as t;
select is(tests.rows(caller, 'select * from public.stock_count_items'), 0::bigint, caller || ' reads no differences')
from unnest(array['sales', 'owner_aal1', 'other_owner', 'no_profile', 'deactivated']) as caller;
select is(tests.rows('owner', 'select * from public.stock_count_items where product_name = ''Chips'' and expected = 20 and counted = 18 and difference = -2'),
  1::bigint, 'the Owner sees 20 expected, 18 counted, −2');
select is(tests.run('owner', 'update public.stock_count_items set counted = 1'), '42501', 'nobody writes a count directly');
select is(tests.message('owner', pg_temp.count_sql(jsonb_build_array(pg_temp.line('cola', 11)))), 'count_pending',
  'a product in a count still waiting is not counted again (it would be corrected twice)');

select is(tests.run(caller, format('select public.decide_approval(%L, true)', (pg_temp.last_request()).id)), '42501',
  caller || ' cannot approve it') from unnest(array['special', 'sales', 'owner_aal1']) as caller;
-- 3 chips are sold before the Owner looks: 17 on record, so the −2 leaves 15.
update public.products set stock_qty = 17 where id = tests.uid('chips');
select is(tests.run('owner', format('select public.decide_approval(%L, true)', (pg_temp.last_request()).id)), 'ok 1', 'the Owner approves');
select is(pg_temp.stock('chips'), 15::numeric, 'the difference is applied, not the counted number: 17 − 2 = 15');
select is((select string_agg(type || ' ' || qty_change || ' ' || stock_after || ' ' || ref_type || ' ' || unit_cost, ', ') from public.stock_movements),
  'count -2 15 count 30.0000', 'one stock movement, only for the product that differed');
select is((select after ->> 'changed' from public.audit_logs where action = 'stock.count'), '1', 'audit-logged: one product corrected');
select is(tests.message('owner', format('select public.decide_approval(%L, true)', (select id from public.approval_requests limit 1))),
  'request_closed', 'it is not applied twice');

-- ---- Sales while counting ------------------------------------------------------------------------------
-- Cola: 12 on the shelf were counted 10 minutes ago; 2 were sold since (10 on record now). No difference.
insert into public.stock_movements (branch_id, product_id, type, qty_change, stock_after, ref_type, ref_id, user_id, user_name, created_at)
values ('tmain', tests.uid('cola'), 'sale', -2, 10, 'sale', 'x', tests.uid('sales'), 'Sales', now() - interval '5 minutes');
update public.products set stock_qty = 10 where id = tests.uid('cola');
select is(tests.run('owner', pg_temp.count_sql(jsonb_build_array(pg_temp.line('cola', 12, 600)), null)), 'ok 1', 'the Owner counts too, without a note');
select is((select row(i.expected, i.difference)::text from public.stock_count_items i join public.stock_counts c on c.id = i.count_id
  where c.counted_by = tests.uid('owner')), '(12,0)', 'what was sold after the count is not a difference');
select is((pg_temp.last_request()).reason, 'Physical count', 'the reason when there is no note');
select is(tests.run('owner', format('select public.decide_approval(%L, true)', (pg_temp.last_request()).id)), 'ok 1', 'approved');
select is(pg_temp.stock('cola'), 10::numeric, 'nothing changes');

-- ---- Rejected, withdrawn, below zero ---------------------------------------------------------------------
select is(tests.run('special', pg_temp.count_sql(jsonb_build_array(pg_temp.line('chips', 0)))), 'ok 1', 'nothing left on the shelf');
select is(tests.run('owner', format('select public.decide_approval(%L, false, %L)', (pg_temp.last_request()).id, 'Count again')), 'ok 1', 'rejected');
select is(pg_temp.stock('chips'), 15::numeric, 'a rejected count changes nothing');
select is(tests.run('special', pg_temp.count_sql(jsonb_build_array(pg_temp.line('chips', 5)))), 'ok 1', 'counted again: 15 → 5');
select is(tests.run('special', format('select public.withdraw_request(%L)', (pg_temp.last_request()).id)), 'ok 1', 'and withdrawn');
select is(tests.run('special', pg_temp.count_sql(jsonb_build_array(pg_temp.line('chips', 5), pg_temp.line('cola', 11)))), 'ok 1', 'a third count: −10 and +1');
update public.products set stock_qty = 8 where id = tests.uid('chips');
select is(tests.message('owner', format('select public.decide_approval(%L, true)', (pg_temp.last_request()).id)), 'stock_negative',
  '8 left, −10 would go below zero: not approved');
select is(pg_temp.stock('cola'), 10::numeric, 'and no other line of that count was applied');

select * from finish();
rollback;
