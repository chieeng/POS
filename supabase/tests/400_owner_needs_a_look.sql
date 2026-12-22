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
select tests.as('other_owner');
select is(public.owner_needs_a_look(), '[]'::jsonb, 'another branch''s Owner sees none of it');
select tests.as_admin();

select * from finish();
rollback;
