-- Stock adjustments: the reason must fit the direction (SRS INV-04, the owner's decision of
-- Dec 20, 2026). Add to stock: Found or Other. Take out of stock: Damage, Loss, Expiry, Store use
-- or Other. Checked by the server for the Owner's adjustments and for Special Sales' requests;
-- a request already waiting with an old pair can still be approved as asked (Dec 22, 2026).
begin;
select * from no_plan();
select tests.fixture();

insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty)
values
  ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips Classic', '00000000-0000-4000-8000-0000000000c1', 'pack', 45, 20),
  ('00000000-0000-4000-8000-0000000000a2', 'tmain', 'WATER-500', 'Water 500 ml', '00000000-0000-4000-8000-0000000000c1', 'pc', 15, 20);

create function pg_temp.pid(p text) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000000' || p)::uuid;
$$;
create function pg_temp.stock(p text) returns numeric language sql as $$
  select stock_qty from public.products where id = pg_temp.pid(p);
$$;

-- ---- The Owner: pairs that don't fit are refused, and change nothing ----------------------------
select is(
  tests.message('owner', format('select public.adjust_stock(%L, %L, %s, %L)', pg_temp.pid('a1'), type, qty, 'x')),
  'wrong_direction',
  format('the Owner cannot adjust %s by %s', type, qty)
)
from (values ('found', -1), ('damage', 1), ('loss', 1), ('expiry', 1), ('store_use', 1)) as t (type, qty);
select is(pg_temp.stock('a1'), 20::numeric, 'a refused adjustment leaves the stock as it was');
select is(
  (select count(*) from public.stock_adjustments),
  0::bigint,
  'and records nothing'
);

-- ---- The Owner: pairs that fit still work ------------------------------------------------------
select is(
  tests.message('owner', format('select public.adjust_stock(%L, %L, %s, %L)', pg_temp.pid('a1'), type, qty, 'x')),
  'ok',
  format('the Owner adjusts %s by %s', type, qty)
)
from (values ('found', 2), ('damage', -1), ('loss', -1), ('expiry', -1), ('store_use', -1), ('other', 3), ('other', -2))
  as t (type, qty);
select is(pg_temp.stock('a1'), 19::numeric, 'every fitting adjustment is applied: 20 + 2 - 4 + 3 - 2');

-- ---- Special Sales: requests are checked the same way ------------------------------------------
select is(
  tests.message('special', format('select public.request_stock_adjustment(%L, %L, %s, %L)', pg_temp.pid('a2'), 'damage', 3, 'Wrong button')),
  'wrong_direction',
  'Special Sales cannot ask to add stock as Damage'
);
select is(
  tests.message('special', format('select public.request_stock_adjustment(%L, %L, %s, %L)', pg_temp.pid('a2'), 'found', -1, 'x')),
  'wrong_direction',
  'nor to take stock out as Found'
);
select is(
  (select count(*) from public.approval_requests),
  0::bigint,
  'a refused request is not saved'
);
select is(
  tests.message('special', format('select public.request_stock_adjustment(%L, %L, %s, %L)', pg_temp.pid('a2'), 'found', 2, 'Behind the shelf')),
  'ok',
  'a fitting request is sent'
);

-- ---- A request already waiting with an old pair can still be approved as asked -----------------
insert into public.approval_requests (branch_id, type, target_type, target_id, before, after, reason, requested_by)
values (
  'tmain', 'stock_adjustment', 'product', pg_temp.pid('a1'), '{}',
  '{"type": "damage", "qty": 3}', 'Sent before the check', tests.uid('special')
);
select is(
  tests.message('owner', format('select public.decide_approval(%L, true, %L)',
    (select id from public.approval_requests where reason = 'Sent before the check'), 'OK')),
  'ok',
  'the Owner approves a request that was waiting with Damage and a plus quantity'
);
select is(pg_temp.stock('a1'), 22::numeric, 'it is applied exactly as asked: 19 + 3');
select is(
  tests.message('owner', format('select public.decide_approval(%L, false, %L)',
    (select id from public.approval_requests where reason = 'Behind the shelf'), 'No')),
  'ok',
  'a waiting request can still be rejected'
);
select is(pg_temp.stock('a2'), 20::numeric, 'a rejected request changes nothing');

select * from finish();
rollback;
