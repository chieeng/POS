-- The drawer report gives the discounts in two parts, deals and preset discounts, as the cart and
-- the slip show them (the Tester's request of Nov 29, 2026; SRS SHIFT-04, POS-03).
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips Classic', '00000000-0000-4000-8000-0000000000c1', 'pack', 45, 40, true);
insert into public.deals (id, branch_id, name, kind, price, set_size, product_ids)
values ('00000000-0000-4000-8000-0000000000d1', 'tmain', '2 for 80', 'quantity', 80, 2,
  '{00000000-0000-4000-8000-0000000000a1}');
insert into public.discounts (id, branch_id, name, kind, value, applies_to)
values ('00000000-0000-4000-8000-0000000000e1', 'tmain', 'Suki 10%', 'percent', 10, 'all');

select is(tests.run('sales', $$select public.open_drawer('{"1": 1000}', null, 'A1B2')$$), 'ok 1', 'today''s drawer opens');
create function pg_temp.drawer() returns uuid language sql as $$
  select id from public.drawer_sessions where branch_id = 'tmain' and business_date = private.manila_today();
$$;
create function pg_temp.sid(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000009' || lpad(p_n::text, 2, '0'))::uuid;
$$;
-- A cash sale of p_packs chips with p_off taken off the line, by a deal, a preset or neither.
create function pg_temp.sale(p_n int, p_packs int, p_off numeric, p_kind text, p_status text) returns void language sql as $$
  insert into public.sales (id, branch_id, receipt_no, session_id, salesperson_id, salesperson_name, device_tag, subtotal, discount_total, total, created_at)
  values (pg_temp.sid(p_n), 'tmain', 'S1-20261129-A1B2-' || p_n, pg_temp.drawer(), tests.uid('sales'), 'Sales', 'A1B2',
    p_packs * 45, p_off, p_packs * 45 - p_off, now());
  insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, unit_cost, discount,
    discount_id, discount_name, deal_id, deal_name, line_total)
  values (pg_temp.sid(p_n), 1, '00000000-0000-4000-8000-0000000000a1', 'Chips Classic', 'CK-12', 'pack', p_packs, 45, 30, p_off,
    case when p_kind = 'preset' then '00000000-0000-4000-8000-0000000000e1'::uuid end,
    case when p_kind = 'preset' then 'Suki 10%' end,
    case when p_kind = 'deal' then '00000000-0000-4000-8000-0000000000d1'::uuid end,
    case when p_kind = 'deal' then '2 for 80' end,
    p_packs * 45 - p_off);
  insert into public.sale_payments (sale_id, line_no, branch_id, method, amount, reference)
  values (pg_temp.sid(p_n), 1, 'tmain', 'cash', p_packs * 45 - p_off, null);
  update public.sales set status = p_status, voided_at = now() where id = pg_temp.sid(p_n) and p_status = 'voided';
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

select is(
  (select jsonb_build_object('all', r -> 'discounts', 'deals', r -> 'dealDiscounts', 'presets', r -> 'presetDiscounts')
   from pg_temp.report() r),
  '{"all": 0, "deals": 0, "presets": 0}'::jsonb,
  'a drawer with no sales has no discounts of either kind'
);

select pg_temp.sale(1, 2, 10, 'deal', 'completed');    -- 2 for 80: ₱10 off
select pg_temp.sale(2, 1, 4.50, 'preset', 'completed'); -- Suki 10%: ₱4.50 off
select pg_temp.sale(3, 1, 0, 'none', 'completed');
select pg_temp.sale(4, 4, 20, 'deal', 'voided');        -- voided: not in the report

select is(
  (select jsonb_build_object('all', r -> 'discounts', 'deals', r -> 'dealDiscounts', 'presets', r -> 'presetDiscounts')
   from pg_temp.report() r),
  '{"all": 14.50, "deals": 10.00, "presets": 4.50}'::jsonb,
  'deals ₱10 and preset discounts ₱4.50 make the ₱14.50 total; the voided sale is left out'
);

select * from finish();
rollback;
