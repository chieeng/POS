-- SEC-14: the Owner's "Needs a look" list (the owner's decision of Nov 29, 2026): role
-- changes, an Owner's new device, and 3 or more void or return requests by one person in a day,
-- from the last 7 days. The Owner only.
begin;
select * from no_plan();
select tests.fixture();

-- Who may read it.
select is(tests.run(caller, 'select public.owner_needs_a_look()'), '42501', caller || ' cannot read it')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1', 'sales', 'special']) as caller;

select tests.as('owner');
select is(public.owner_needs_a_look(), '[]'::jsonb, 'nothing to look at: an empty list');
select tests.as_admin();

-- A role change today, and one 8 days ago (too old).
insert into public.audit_logs (branch_id, action, actor_id, target_type, target_id, before, after, created_at)
values
  ('tmain', 'user.setRole', tests.uid('owner'), 'user', tests.uid('sales')::text,
   '{"role": "sales"}', '{"role": "special_sales"}', now() - interval '1 hour'),
  ('tmain', 'user.setRole', tests.uid('owner'), 'user', tests.uid('special')::text,
   '{"role": "sales"}', '{"role": "special_sales"}', now() - interval '8 days');

-- The Owner signs in on A1B2 twice (known after the first), then on Z9Z9 (new). Sales on a new
-- device is not listed: only the Owner's devices are.
insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, created_at)
values
  ('tmain', 'auth.signIn', tests.uid('owner'), 'A1B2', 'user', tests.uid('owner')::text, now() - interval '20 days'),
  ('tmain', 'auth.signIn', tests.uid('owner'), 'A1B2', 'user', tests.uid('owner')::text, now() - interval '2 hours'),
  ('tmain', 'auth.signIn', tests.uid('owner'), 'Z9Z9', 'user', tests.uid('owner')::text, now() - interval '30 minutes'),
  ('tmain', 'auth.signIn', tests.uid('sales'), 'S5S5', 'user', tests.uid('sales')::text, now() - interval '10 minutes');

-- Sales asks 3 voids/returns today (listed); Special asks 2 (not listed).
insert into public.approval_requests (branch_id, type, target_type, target_id, before, after, reason, requested_by, created_at)
select 'tmain', t.type, 'sale', gen_random_uuid(), '{"status": "completed"}', '{"status": "voided"}', 'Rang up twice',
  tests.uid(t.who), now() - make_interval(mins => t.n)
from (values ('sale_void', 'sales', 5), ('sale_return', 'sales', 6), ('sale_void', 'sales', 7),
             ('sale_void', 'special', 8), ('sale_return', 'special', 9)) as t(type, who, n)
where (now() at time zone 'Asia/Manila')::date = ((now() - interval '10 minutes') at time zone 'Asia/Manila')::date;

select tests.as('owner');
select is(
  (select jsonb_agg(item - 'at' - 'day' order by ord)
   from jsonb_array_elements(public.owner_needs_a_look()) with ordinality as e(item, ord)),
  case when (now() at time zone 'Asia/Manila')::date = ((now() - interval '10 minutes') at time zone 'Asia/Manila')::date
  then jsonb_build_array(
    jsonb_build_object('kind', 'manyRequests', 'name', 'Sales', 'count', 3),
    jsonb_build_object('kind', 'newDevice', 'name', 'Owner', 'deviceTag', 'Z9Z9'),
    jsonb_build_object('kind', 'roleChange', 'name', 'Sales', 'before', 'sales', 'after', 'special_sales', 'by', 'Owner'))
  else jsonb_build_array(
    jsonb_build_object('kind', 'newDevice', 'name', 'Owner', 'deviceTag', 'Z9Z9'),
    jsonb_build_object('kind', 'roleChange', 'name', 'Sales', 'before', 'sales', 'after', 'special_sales', 'by', 'Owner'))
  end,
  'newest first: 3 requests by Sales today, the Owner''s new device Z9Z9, a role change; not the old change, the known device, Sales'' device or Special''s 2 requests'
);
select tests.as_admin();
-- POS-14: sales kept with another price, discount or deal than the store's: one item per person
-- and day. Not listed: a sale with other flags, one older than 7 days, a corrected one, and one made online
-- (from before such sales were refused).
insert into public.categories (id, branch_id, name)
values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Snacks');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price)
values ('00000000-0000-4000-8000-0000000000f1', 'tmain', 'CK-1', 'Chips', '00000000-0000-4000-8000-0000000000c1', 'pc', 45);
insert into public.sales (id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag, subtotal, total, status, flags, made_offline, created_at, synced_at)
select md5('look-' || n)::uuid, 'tmain', 'S1-20261226-S1S1-' || n, tests.uid(who), initcap(who), 'S1S1', 40, 40, status, flags, n <> 7, at, at
from (values
  (1, 'sales', 'completed', array['price_changed'], now() - interval '1 minute'),
  (2, 'sales', 'completed', array['deal_changed', 'late'], now() - interval '1 minute'),
  (3, 'special', 'completed', array['discount_changed'], now()),
  (4, 'special', 'completed', array['stock_negative'], now()),
  (5, 'special', 'completed', array['price_changed'], now() - interval '8 days'),
  (6, 'special', 'corrected', array['price_changed'], now()),
  (7, 'special', 'completed', array['price_changed'], now())
) as t (n, who, status, flags, at);
insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, list_price, line_total)
values (md5('look-1')::uuid, 1, '00000000-0000-4000-8000-0000000000f1', 'Chips', 'CK-1', 'pc', 2, 40, 45, 80);
select tests.as('owner');
select is(
  (select jsonb_agg(item - 'at' - 'day' order by ord)
   from jsonb_array_elements(public.owner_needs_a_look()) with ordinality as e(item, ord)
   where item ->> 'kind' = 'salePrice'),
  jsonb_build_array(
    jsonb_build_object('kind', 'salePrice', 'name', 'Special', 'userId', tests.uid('special'), 'count', 1, 'saleId', md5('look-3')::uuid, 'less', 0),
    jsonb_build_object('kind', 'salePrice', 'name', 'Sales', 'userId', tests.uid('sales'), 'count', 2, 'saleId', null, 'less', 10.00)),
  'the sales with another price: one by Special, two by Sales, ₱10.00 below the store''s prices'
);

select tests.as('other_owner');
select is(public.owner_needs_a_look(), '[]'::jsonb, 'another branch''s Owner sees none of it');
select tests.as_admin();

select * from finish();
rollback;
