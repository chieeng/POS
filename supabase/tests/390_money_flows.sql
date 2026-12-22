-- Money flows, start to finish (the owner's request of Nov 29, 2026): the checks the owner and
-- the Tester did by hand, through the same functions the app calls, so a later change can't
-- break them unseen. SRS POS-03, POS-04, POS-06, POS-14, SHIFT-01, SHIFT-02, SHIFT-03, SHIFT-04,
-- ATT-06, ATT-09.
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Grocery');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values
  ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips Classic', '00000000-0000-4000-8000-0000000000c1', 'pack', 45, 20, true),
  ('00000000-0000-4000-8000-0000000000a2', 'tmain', 'COF-1', 'Test Coffee', '00000000-0000-4000-8000-0000000000c1', 'sachet', 14, 18, true),
  ('00000000-0000-4000-8000-0000000000a3', 'tmain', 'RICE', 'Rice', '00000000-0000-4000-8000-0000000000c1', 'kg', 90.50, 10, true);
insert into public.deals (id, branch_id, name, kind, price, set_size, product_ids)
values ('00000000-0000-4000-8000-0000000000d1', 'tmain', 'Chips 2 for 80', 'quantity', 80, 2,
  '{00000000-0000-4000-8000-0000000000a1}');
insert into public.discounts (id, branch_id, name, kind, value, applies_to, product_ids)
values ('00000000-0000-4000-8000-0000000000e1', 'tmain', 'Suki 10%', 'percent', 10, 'products',
  '{00000000-0000-4000-8000-0000000000a2}');

create function pg_temp.sid(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000007' || lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.l(p_product text, p_qty numeric, p_price numeric, p_extra jsonb default '{}')
returns jsonb language sql as $$
  select jsonb_build_object('product_id', '00000000-0000-4000-8000-0000000000' || p_product,
    'qty', p_qty, 'unit_price', p_price) || p_extra;
$$;
-- A cash sale by Sales: the lines, the total charged and the cash handed over.
create function pg_temp.sale(p_n int, p_lines jsonb, p_total numeric, p_cash numeric, p_extra jsonb default '{}')
returns text language sql as $$
  select tests.message('sales', format('select public.complete_sale(%L, %L)',
    jsonb_build_object(
      'id', pg_temp.sid(p_n), 'receipt_no', 'S1-20261129-A1B2-' || p_n,
      'made_at', now(), 'offline', false, 'round_cash', true, 'vat_rate', null,
      'total', p_total, 'lines', p_lines,
      'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', p_cash))
    ) || p_extra, 'A1B2'));
$$;
create function pg_temp.row(p_n int) returns text language sql as $$
  select concat_ws(' | ', subtotal, discount_total, rounding, total, change,
    coalesce(array_to_string(flags, ','), ''), case when session_id is null then 'waiting' else 'in a drawer' end)
  from public.sales where id = pg_temp.sid(p_n);
$$;
create function pg_temp.stock(p_product text) returns numeric language sql as $$
  select stock_qty from public.products where id = ('00000000-0000-4000-8000-0000000000' || p_product)::uuid;
$$;
create function pg_temp.drawer() returns uuid language sql as $$
  select id from public.drawer_sessions where branch_id = 'tmain' order by opened_at desc limit 1;
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---- 1. An offline sale made before the drawer opens joins it when it opens (POS-14) ---------
select is(
  pg_temp.sale(1, jsonb_build_array(pg_temp.l('a2', 1, 14)), 14, 14,
    -- 10 minutes ago, but never before today's Manila midnight (a CI run just after midnight).
    jsonb_build_object('offline', true, 'made_at', greatest(now() - interval '10 minutes',
      (private.manila_today()::timestamp at time zone 'Asia/Manila')))),
  'ok', 'a ₱14 coffee sold offline, with no drawer open yet');
select is(pg_temp.row(1), '14.00 | 0.00 | 0.00 | 14.00 | 0.00 |  | waiting', 'it waits for a drawer');

-- ---- 2. Opening count: blind, by denomination (SHIFT-01) -------------------------------------
select is(tests.run('special', $$select public.open_drawer('{"1000": 1}', null, 'C3D4')$$), 'ok 1',
  'Special Sales opens the drawer with ₱1,000 counted (the first drawer: nothing to compare with)');
select is(pg_temp.row(1), '14.00 | 0.00 | 0.00 | 14.00 | 0.00 |  | in a drawer',
  'the offline sale joins it, not late (made today)');

-- ---- 3. Cart: a deal, a preset discount and cash rounding (POS-03, POS-04) -------------------
-- 2 chips at ₱45 in "2 for 80" (₱10 off), 1 coffee at ₱14 with Suki 10% (₱1.40 off), and
-- 0.4 kg of rice at ₱90.50 (₱36.20): ₱140.20 - ₱11.40 = ₱128.80, charged ₱129.00 in cash.
select is(
  pg_temp.sale(2, jsonb_build_array(
      pg_temp.l('a1', 2, 45, jsonb_build_object('deal_id', '00000000-0000-4000-8000-0000000000d1', 'discount', 10)),
      pg_temp.l('a2', 1, 14, jsonb_build_object('discount_id', '00000000-0000-4000-8000-0000000000e1', 'discount', 1.40)),
      pg_temp.l('a3', 0.4, 90.50)),
    129, 150),
  'ok', 'the cart with a deal, a preset discount and rice by weight is paid with ₱150 cash');
select is(pg_temp.row(2), '140.20 | 11.40 | 0.20 | 129.00 | 21.00 |  | in a drawer',
  '₱128.80 rounds to ₱129.00 (+₱0.20); change ₱21.00');
select is(
  array[pg_temp.stock('a1'), pg_temp.stock('a2'), pg_temp.stock('a3')],
  array[18, 16, 9.6]::numeric[],
  'stock: chips 20 - 2, coffee 18 - 1 - 1, rice 10 - 0.4 kg');

-- ---- 4. Cash in and out (SHIFT-02) -------------------------------------------------------------
select is(tests.run('sales', $$select public.record_drawer_entry('cash_in', 100, 'change_fund')$$), 'ok 1',
  'cash in ₱100 (change fund)');
select is(tests.run('sales', $$select public.record_drawer_entry('cash_out', 50, 'expense', 'Ice')$$), 'ok 1',
  'cash out ₱50 (expense)');

-- ---- 5. Closing: blind count, then expected and short (SHIFT-03) -------------------------------
-- Expected: ₱1,000 opening + ₱14 + ₱129 cash sales + ₱100 in - ₱50 out = ₱1,193.00.
select is(tests.run('special', 'select public.drawer_expected_cash()'), '42501',
  'Special Sales can''t see the expected cash before counting');
select tests.as('special');
select is(
  public.close_drawer('{"1000": 1, "100": 1, "50": 1, "20": 2}', 'Short after the count', 'C3D4'),
  '{"expected": 1193.00, "counted": 1190.00, "overShort": -3.00, "late": false, "waitingCash": 0.00}'::jsonb,
  'counted ₱1,190.00 against ₱1,193.00 expected: short ₱3.00, shown only after the count');
select tests.as_admin();

-- ---- 6. The drawer report (SHIFT-04) -----------------------------------------------------------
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
grant execute on function pg_temp.report() to authenticated;
select is(
  (select jsonb_build_object('count', r -> 'count', 'total', r -> 'total', 'discounts', r -> 'discounts',
     'deals', r -> 'dealDiscounts', 'presets', r -> 'presetDiscounts')
   from pg_temp.report() r),
  '{"count": 2, "total": 143.00, "discounts": 11.40, "deals": 10.00, "presets": 1.40}'::jsonb,
  'the report: 2 sales, ₱143.00, discounts ₱11.40 = deals ₱10.00 + presets ₱1.40');

-- ---- 7. An offline sale that syncs after the close waits for the next drawer (POS-14) ----------
select is(
  pg_temp.sale(3, jsonb_build_array(pg_temp.l('a2', 1, 14)), 14, 14,
    jsonb_build_object('offline', true, 'made_at', now() - interval '1 day')),
  'ok', 'yesterday''s offline ₱14 sale syncs after today''s drawer closed');
select is(pg_temp.row(3), '14.00 | 0.00 | 0.00 | 14.00 | 0.00 |  | waiting',
  'a closed drawer takes no more sales: it waits');
select lives_ok(
  $$select private.attach_waiting_sales('tmain', pg_temp.drawer(), private.manila_today() + 1)$$,
  'tomorrow''s drawer opens');
select is(pg_temp.row(3), '14.00 | 0.00 | 0.00 | 14.00 | 0.00 | late | in a drawer',
  'and the sale joins it, flagged late (its cash may be in an earlier count)');

-- ---- 8. Late deduction: minutes kept, flat amount kept with the day (ATT-06, ATT-09) -----------
-- The store's latest time in is set to an hour ago, so the clock-in is about 60 minutes late.
-- The afternoon and closing lines move to just before midnight, so it counts as a morning start.
-- Skipped in the first 90 minutes after midnight (Manila), when an hour ago is yesterday, and
-- after 11:45 PM.
select case when extract(hour from now() at time zone 'Asia/Manila') * 60
    + extract(minute from now() at time zone 'Asia/Manila') between 90 and 1425 then
  lives_ok($$update public.branches set morning_clock_in = ((now() at time zone 'Asia/Manila') - interval '60 minutes')::time,
      afternoon_line = '23:55', afternoon_clock_in = '23:56', morning_out_line = '23:57', earliest_out = '23:58', grace_minutes = 15, late_deduction = 'flat', late_penalty = 50
    where id = 'tmain'$$, 'the store: latest time in an hour ago, 15-minute grace, flat ₱50 late deduction')
  else skip('too close to midnight to test a late clock-in', 1) end;
select case when extract(hour from now() at time zone 'Asia/Manila') * 60
    + extract(minute from now() at time zone 'Asia/Manila') between 90 and 1425 then
  is(tests.run('sales', $$select public.clock_in('{"clientId": "00000000-0000-4000-8000-00000000f001", "deviceAt": null, "lat": null, "lng": null, "accuracy": null}')$$),
    'ok 1', 'Sales clocks in')
  else skip('too close to midnight to test a late clock-in', 1) end;
select case when extract(hour from now() at time zone 'Asia/Manila') * 60
    + extract(minute from now() at time zone 'Asia/Manila') between 90 and 1425 then
  is((select jsonb_build_object('late', a.late_minutes between 59 and 61, 'rule', a.rules ->> 'lateRule',
        'flat', (a.rules ->> 'lateFlat')::numeric)
      from public.attendance a where a.user_id = tests.uid('sales')),
    '{"late": true, "rule": "flat", "flat": 50}'::jsonb,
    'about 60 minutes late, with the flat ₱50 rule kept on the day')
  else skip('too close to midnight to test a late clock-in', 1) end;
update public.branches set late_deduction = 'none' where id = 'tmain';
select case when extract(hour from now() at time zone 'Asia/Manila') * 60
    + extract(minute from now() at time zone 'Asia/Manila') between 90 and 1425 then
  is((select a.rules ->> 'lateRule' from public.attendance a where a.user_id = tests.uid('sales')),
    'flat', 'a later settings change leaves the day''s rule as it was (ATT-09)')
  else skip('too close to midnight to test a late clock-in', 1) end;

select * from finish();
rollback;
