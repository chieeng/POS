-- The view-only role (AUTH-06; the owner's decision of Dec 30, 2026): stored as 'viewer', shown as
-- "Owner". It is refused everywhere except a short list, and a function, table or policy added
-- later without a check fails here by itself.
begin;
select * from no_plan();
select tests.fixture();

-- ---- The three older roles keep exactly what they had ----------------------------------------
-- What has_access() was before the new role: active, and the Admin only with the second step.
create function pg_temp.access(p_caller text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.as(p_caller);
  select private.has_access()::text || '/' ||
    (private.is_active() and coalesce(private."current_role"() <> 'owner' or private.is_aal2(), false))::text into v;
  perform tests.as_admin();
  return v;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select is(pg_temp.access(caller), 'true/true', caller || ' has access, as before')
from unnest(array['sales', 'special', 'owner', 'other_owner', 'sales9']) as caller;
select is(pg_temp.access(caller), 'false/false', caller || ' has no access, as before')
from unnest(array['no_profile', 'deactivated', 'signed_out', 'owner_aal1']) as caller;
select is(pg_temp.access('viewer'), 'false/true', 'the old rule would have let the viewer in; the list does not');

-- ---- Every function --------------------------------------------------------------------------
create temp table allowed_functions (name text primary key);
insert into allowed_functions values
  ('viewer_store'), ('viewer_staff'), ('viewer_person'), ('viewer_sales'), ('viewer_stock'),
  ('record_sign_in'), ('record_account_event'), ('session_unused');

create temp table calls as
select p.proname as name, p.oid,
  format('select public.%I(%s)', p.proname, coalesce((
    select string_agg('null::' || format_type(t.type, null), ', ' order by t.n)
    from unnest(p.proargtypes::oid[]) with ordinality as t (type, n)
  ), '')) as statement
from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  and has_function_privilege('authenticated', p.oid, 'execute');

-- Three do not answer 42501 to empty input: two read their reason first, and one only reads the
-- attendance table, whose own rule gives the viewer nothing.
create temp table read_first (name text primary key, statement text, answer text);
insert into read_first values
  ('mark_attendance_day', $$select public.mark_attendance_day(tests.uid('sales'), current_date, 'absent', 'Reason')$$, '42501'),
  ('reopen_drawer', $$select public.reopen_drawer(gen_random_uuid(), 'Reason')$$, '42501'),
  ('attendance_first_days', 'select * from public.attendance_first_days()', 'ok 0');
select is(tests.run('viewer', statement), answer, 'viewer is refused: ' || name) from read_first;

select cmp_ok((select count(*) from calls), '>=', 80::bigint, 'the list of functions is the real one');
select is(tests.run('viewer', statement), '42501', 'viewer is refused: ' || name)
from calls where name not in (select name from allowed_functions union select name from read_first) order by name;
select is(tests.run('sales', 'select public.drawer_today()'), 'ok 1', 'the same call does work for Sales');

-- Direct calls into `private` are not reachable from the app, but are refused all the same.
select is(
  tests.run('viewer', replace(c.statement, 'select public.', 'select private.')), '42501',
  'viewer is refused: private ' || c.name
)
from calls c
where c.name not in (select name from allowed_functions union select name from read_first) and exists (
  select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = c.name
    and has_function_privilege('authenticated', p.oid, 'execute')
) order by c.name;

-- The user functions belong to the service role (the Edge Function), never to a signed-in user.
select ok(not has_function_privilege('authenticated', p.oid, 'execute'), p.proname || ' is closed to signed-in users')
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\_%';

-- ---- Every table, file and live update --------------------------------------------------------
select is(
  tests.rows('viewer', format('select * from public.%I', c.relname)),
  case when c.relname = 'profiles' then 1
    when has_table_privilege('authenticated', c.oid, 'select') then 0 else -1 end::bigint,
  'viewer reads nothing from ' || c.relname || case when c.relname = 'profiles' then ' but themselves' else '' end
)
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') order by c.relname;

select is(tests.rows('viewer', $$select 1 from public.profiles where id = tests.uid('viewer')$$), 1::bigint,
  'the one profile is their own');

-- An empty table says nothing, so the rules are read too: every policy asks one of these checks,
-- and each check refuses the viewer.
select ok(
  coalesce(qual, '') || coalesce(with_check, '') ~
    'private\.(has_access|is_owner|can_add_catalog|can_read_receipt|own_finalized_run|own_finalized_payslip|photo_in_branch|can_upload_photo|can_delete_photo)\(',
  format('%s: %s asks a check that refuses the viewer', tablename, policyname)
)
from pg_policies
where schemaname in ('public', 'storage', 'realtime')
  and policyname not in ('profiles_select_own', 'devices_select_own', 'devices_insert_own', 'devices_update_own');

select is(tests.rows('viewer', 'select 1 where ' || check_call), 0::bigint, check_call || ' is false for the viewer')
from unnest(array[
  'private.has_access()', 'private.is_owner()', 'private.can_add_catalog()'
]) as check_call;

select ok(c.relrowsecurity, c.relname || ' has Row Level Security')
from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');

-- Live updates follow the same table rules; private channels have no rule, so nobody joins one.
select ok(c.relrowsecurity, 'live updates of ' || p.tablename || ' go through Row Level Security')
from pg_publication_tables p join pg_class c on c.oid = format('%I.%I', p.schemaname, p.tablename)::regclass
where p.pubname = 'supabase_realtime';
select is((select count(*) from pg_policies where schemaname = 'realtime'), 0::bigint, 'no rule opens a live channel');

-- No direct writes, except the row of their own device.
select is_empty($$
  select c.relname, a.attname, v.right_name
  from pg_class c
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  cross join unnest(array['INSERT', 'UPDATE']) as v (right_name)
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname <> 'devices'
    and has_column_privilege('authenticated', c.oid, a.attname, v.right_name)
$$, 'signed-in users write to no table directly but devices');
select is_empty($$
  select c.relname from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
    and (has_table_privilege('authenticated', c.oid, 'DELETE') or has_table_privilege('authenticated', c.oid, 'TRUNCATE'))
$$, 'signed-in users delete nothing directly');

-- Product photos.
insert into public.categories (id, branch_id, name) values ('00000000-0000-4000-8000-0000000000c1', 'tmain', 'Grocery');
insert into public.products (id, branch_id, sku, name, category_id, unit, sell_price, stock_qty, active)
values ('00000000-0000-4000-8000-0000000000a1', 'tmain', 'CK-12', 'Chips', '00000000-0000-4000-8000-0000000000c1', 'pack', 45, 50, true),
  ('00000000-0000-4000-8000-0000000000a2', 'tmain', 'RICE', 'Rice', '00000000-0000-4000-8000-0000000000c1', 'kg', 100, 50, true);
insert into storage.objects (bucket_id, name, owner_id)
values ('product-images', 'products/00000000-0000-4000-8000-0000000000a1/00000000-0000-4000-8000-0000000000f1-200.jpg', tests.uid('viewer')::text);
select is(tests.rows('sales', 'select 1 from storage.objects'), 1::bigint, 'Sales sees the photo');
select is(tests.rows('viewer', 'select 1 from storage.objects'), 0::bigint, 'viewer sees no photo');
select is(tests.run('viewer', $$insert into storage.objects (bucket_id, name, owner_id)
  values ('product-images', 'products/00000000-0000-4000-8000-0000000000a1/00000000-0000-4000-8000-0000000000f2-200.jpg', tests.uid('viewer')::text)$$),
  '42501', 'viewer adds no photo');
select is(tests.run('viewer', $$update storage.objects set name = 'x'$$), 'ok 0', 'viewer changes no photo');
select isnt(tests.run('viewer', 'delete from storage.objects'), 'ok 1', 'viewer deletes no photo');

-- ---- Signing in -------------------------------------------------------------------------------
select is(tests.run('viewer', $$select public.record_sign_in('V1V1')$$), 'ok 1', 'their sign-in is recorded');
select is(tests.run('viewer', $$select public.record_account_event('auth.passwordSet', 'V1V1')$$), 'ok 1', 'and their new password');
select is(tests.message('viewer', $$do 'begin if public.session_unused() then raise exception ''unused''; end if; end'$$), 'ok',
  'the 7-day check answers');
select is(tests.run('viewer', $$insert into public.devices (user_id, device_tag, label) values (tests.uid('viewer'), 'V1V1', 'iPhone')$$),
  'ok 1', 'their own device is registered');
select is(tests.run('viewer', $$insert into public.devices (user_id, device_tag, label) values (tests.uid('sales'), 'V2V2', 'iPhone')$$),
  '42501', 'nobody else''s');
select is(tests.rows('viewer', 'select 1 from public.devices'), 1::bigint, 'they see only their own device');
select is(tests.rows('owner', $$select 1 from public.devices where user_id = tests.uid('viewer')$$), 1::bigint, 'the Admin sees it too');

-- ---- The account: made by the Admin, and never changed into or out of -----------------------------
create function pg_temp.set_role(p_who text, p_role text) returns text language sql as $$
  select tests.message('service', format('select public.admin_set_role(%L, %L, %L)', tests.uid('owner'), tests.uid(p_who), p_role));
$$;
select is(pg_temp.set_role('sales', 'viewer'), 'role_fixed', 'Sales cannot become the viewer');
select is(pg_temp.set_role('special', 'viewer'), 'role_fixed', 'nor Special Sales');
select is(pg_temp.set_role('viewer', r), 'role_fixed', 'the viewer cannot become ' || r)
from unnest(array['sales', 'special_sales', 'owner']) as r;
select is((select role from public.profiles where id = tests.uid('viewer')), 'viewer', 'nothing changed');
select is(pg_temp.set_role('sales', 'special_sales'), 'ok', 'the other roles still change');
select is(pg_temp.set_role('sales', 'sales'), 'ok', 'and back');

insert into auth.users (instance_id, id, aud, role, email)
values ('00000000-0000-0000-0000-000000000000', tests.uid('viewer2'), 'authenticated', 'authenticated', 'viewer2@tests.pos');
select is(tests.run('service', format('select public.admin_create_profile(%L, %L, %L, %L, %L, %L)', tests.uid(actor),
  tests.uid('viewer2'), 'viewer2@tests.pos', 'Lola', 'viewer', 'V2')), '42501', actor || ' cannot make one')
from unnest(array['viewer', 'sales', 'special']) as actor;
select is(tests.run('service', format('select public.admin_create_profile(%L, %L, %L, %L, %L, %L)', tests.uid('owner'),
  tests.uid('viewer2'), 'viewer2@tests.pos', 'Lola', 'viewer', 'V2')), 'ok 1', 'the Admin makes one');

-- ---- The three reads: who, and what ---------------------------------------------------------------
create temp table reads (name text, statement text);
insert into reads values
  ('viewer_store', $$select public.viewer_store('today')$$),
  ('viewer_staff', $$select public.viewer_staff('today')$$),
  ('viewer_sales', 'select public.viewer_sales()'),
  ('viewer_stock', 'select public.viewer_stock()'),
  ('viewer_person', format('select public.viewer_person(%L, ''today'')', tests.uid('sales')));
grant select on reads to authenticated, anon;
select is(tests.run(caller, statement), '42501', caller || ' is refused: ' || name)
from reads, unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1', 'sales', 'special', 'owner']) as caller;
select is(tests.run('viewer', statement), 'ok 1', 'viewer reads ' || name) from reads;
select is(tests.message('viewer', $$select public.viewer_store('year')$$), 'invalid_input', 'only today, week and month');
select is(tests.message('viewer', $$select public.viewer_store(null)$$), 'invalid_input', 'and never nothing');
select is(tests.message('viewer', format('select public.viewer_person(%L, ''week'')', tests.uid(who))), 'not_found', who || ' is not a person to look at')
from unnest(array['sales9', 'viewer', 'nobody']) as who;

create function pg_temp.read(p_statement text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as('viewer');
  execute p_statement into v;
  perform tests.as_admin();
  return v;
end;
$$;
create function pg_temp.day(p_ago int) returns date language sql as $$ select private.manila_today() - p_ago; $$;
create function pg_temp.at(p_ago int, p_time time) returns timestamptz language sql as $$
  select (pg_temp.day(p_ago) + p_time) at time zone 'Asia/Manila';
$$;
create function pg_temp.sale(p_n int, p_who text, p_ago int, p_product text, p_qty numeric, p_price numeric, p_cost numeric,
  p_status text default 'completed', p_time time default '00:00')
returns void language sql as $$
  insert into public.sales (id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag, subtotal, discount_total,
    rounding, total, status, voided_at, created_at)
  values (('00000000-0000-4000-8000-0000000006' || lpad(p_n::text, 2, '0'))::uuid, 'tmain', 'S1-20261203-A1B2-' || p_n, tests.uid(p_who), p_who,
    'A1B2', p_qty * p_price, 0, 0, p_qty * p_price, p_status, case when p_status = 'voided' then now() end, pg_temp.at(p_ago, p_time));
  insert into public.sale_items (sale_id, line_no, product_id, name, sku, unit, qty, unit_price, unit_cost, discount, line_total)
  select ('00000000-0000-4000-8000-0000000006' || lpad(p_n::text, 2, '0'))::uuid, 1, p.id, p.name, p.sku, p.unit, p_qty, p_price,
    p_cost, 0, p_qty * p_price
  from public.products p where p.id = ('00000000-0000-4000-8000-0000000000' || p_product)::uuid;
$$;

-- Everything happens at midnight Manila, so it is "so far today" at any hour the test runs.
select pg_temp.sale(1, 'sales', 0, 'a1', 4, 45, 30);      -- today: ₱180, cost ₱120
select pg_temp.sale(2, 'special', 0, 'a2', 3, 100, 70);   -- today: ₱300, cost ₱210
select pg_temp.sale(3, 'sales', 0, 'a1', 1, 45, 30, 'voided');
select pg_temp.sale(4, 'sales', 7, 'a1', 2, 45, 30);      -- a week ago, same time: ₱90
select pg_temp.sale(5, 'sales', 7, 'a1', 9, 45, 30, 'completed', '23:59:59'); -- a week ago, late at night
insert into public.returns (branch_id, sale_id, items, refund_amount, refund_method, refund_reference, reason, created_by, created_by_name, created_at)
values ('tmain', '00000000-0000-4000-8000-000000000601',
  '[{"lineNo": 1, "productId": "00000000-0000-4000-8000-0000000000a1", "qty": 1, "refund": 45, "condition": "stock", "unitCost": 30}]',
  45, 'gcash', 'RF-0001', 'Changed mind', tests.uid('owner'), 'Owner', pg_temp.at(0, '00:00'));

create temp table store as select pg_temp.read($$select public.viewer_store('today')$$) as v;
-- 180 + 300 - 45 back = 435. Profit: (180 - 120) + (300 - 210) - (45 - 30) = 135.
select is((select (v ->> 'sales')::numeric from store), 435::numeric, 'sales today, less what was given back');
select is((select (v ->> 'before')::numeric from store), 90::numeric, 'the same day last week, only up to this time of day');
select is((select (v ->> 'profit')::numeric from store), 135::numeric, 'profit today');
select is((select (v ->> 'noCost')::boolean from store), false, 'every item has a cost');
select is((select v -> 'best' from store), '[{"name": "Rice", "amount": 300}, {"name": "Chips", "amount": 180}]'::jsonb,
  'best sellers: a name and an amount, no cost');
select is((select jsonb_array_length(v -> 'days') from store), 7, 'seven days');
select is((select v #>> '{days,6,day}' from store), pg_temp.day(0)::text, 'that end today');
select is((select (d ->> 'sales')::numeric from store, jsonb_array_elements(v -> 'days') d where (d ->> 'day')::date = pg_temp.day(0)),
  435::numeric, 'today''s bar is today''s sales');
select is((select array_agg(k order by k) from store, jsonb_object_keys(v) k),
  array['before', 'best', 'days', 'drawer', 'from', 'lowOrOut', 'noCost', 'profit', 'sales', 'to', 'today'], 'and nothing else is sent');

-- The same figures as the Admin's Reports, for each range.
create function pg_temp.report(p_from date) returns jsonb language plpgsql as $$
declare v jsonb; v_today date := private.manila_today();
begin
  perform tests.as('owner');
  v := public.owner_report(p_from, v_today);
  perform tests.as_admin();
  return v;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;
update public.branches set features = features || '{"reports": true}' where id = 'tmain';
select is((s.v ->> 'sales') || ' ' || (s.v ->> 'profit'), (r.v #>> '{totals,net}') || ' ' || (r.v #>> '{profit,gross}'),
  'sales and profit equal Reports: ' || k)
from unnest(array['today', 'week', 'month']) as k
cross join lateral (select pg_temp.read(format('select public.viewer_store(%L)', k)) as v) s
cross join lateral (select pg_temp.report((s.v ->> 'from')::date) as v) r;
update public.sale_items set unit_cost = null where sale_id = '00000000-0000-4000-8000-000000000602';
select is((pg_temp.read($$select public.viewer_store('today')$$) ->> 'noCost')::boolean, true, 'an item without a cost is said');

-- Yesterday's drawer. An open drawer never sends an amount.
create function pg_temp.drawer() returns jsonb language sql as $$ select pg_temp.read($q$select public.viewer_store('today')$q$) -> 'drawer'; $$;
select is(pg_temp.drawer(), '{"state": "none", "amount": null}'::jsonb, 'no drawer yesterday');
insert into public.drawer_sessions (id, branch_id, business_date, status, opened_by, opened_by_name, open_device_tag, opening_cash)
values ('00000000-0000-4000-8000-0000000000e1', 'tmain', pg_temp.day(1), 'open', tests.uid('special'), 'Special', 'A1B2', 1000);
select is(pg_temp.drawer(), '{"state": "open", "amount": null}'::jsonb, 'still open: no amount');
update public.drawer_sessions set status = 'closed', closed_at = now(), counted_cash = 980, expected_cash = 1000, over_short = -20;
select is(pg_temp.drawer(), '{"state": "short", "amount": 20}'::jsonb, 'short by 20');
update public.drawer_sessions set over_short = 5;
select is(pg_temp.drawer(), '{"state": "over", "amount": 5}'::jsonb, 'over by 5');
update public.drawer_sessions set over_short = 0;
select is(pg_temp.drawer(), '{"state": "matched", "amount": null}'::jsonb, 'matched');
update public.drawer_sessions set status = 'not_counted', counted_cash = null, over_short = null;
select is(pg_temp.drawer(), '{"state": "not_counted", "amount": null}'::jsonb, 'never counted');

-- Staff: Sales in and late today, Special on the usual rest day, Former (switched off) not listed.
update public.profiles set created_at = now() - interval '40 days' where branch_id = 'tmain';
update public.profiles set rest_weekday = extract(dow from pg_temp.day(0)) where id = tests.uid('special');
insert into public.attendance (branch_id, user_id, user_name, work_date, kind, in_at, out_at, late_minutes, in_lat, in_lng, note,
  start_type, day_type, day_credit)
values
  ('tmain', tests.uid('sales'), 'Sales', pg_temp.day(0), 'worked', pg_temp.at(0, '08:20'), null, 20, 1.5, 2.5, 'secret note', 'morning', null, null),
  ('tmain', tests.uid('sales'), 'Sales', pg_temp.day(35), 'worked', pg_temp.at(35, '08:00'), pg_temp.at(35, '18:00'), 0, null, null, null, 'morning', 'whole', 1);
create temp table staff as select pg_temp.read($$select public.viewer_staff('today')$$) as v;
select is((select v - 'people' from staff), jsonb_build_object('today', pg_temp.day(0), 'from', pg_temp.day(0), 'to', pg_temp.day(0),
  'here', 1, 'late', 1, 'absent', 0), 'here, late, absent');
select is((select jsonb_agg(p ->> 'name' order by n) from staff, jsonb_array_elements(v -> 'people') with ordinality as t (p, n)),
  '["Special", "Sales", "Gone"]'::jsonb, 'most sales first; no viewer, nobody switched off');
select is((select p - 'id' - 'in' from staff, jsonb_array_elements(v -> 'people') p where p ->> 'name' = 'Sales'),
  '{"name": "Sales", "state": "in", "out": null, "lateMinutes": 20, "sales": 135, "count": 1, "daysIn": 1, "late": 1, "absent": 0}'::jsonb,
  'Sales: in, late 20 minutes, ₱180 less ₱45 back');
select is((select p ->> 'state' from staff, jsonb_array_elements(v -> 'people') p where p ->> 'name' = 'Special'), 'rest', 'the usual rest day');
select is((select p ->> 'state' from staff, jsonb_array_elements(v -> 'people') p where p ->> 'name' = 'Gone'), 'not_in', 'not in yet is not absent');
select is((select sum((p ->> 'sales')::numeric) from staff, jsonb_array_elements(v -> 'people') p), 435::numeric,
  'the people add up to the store');

-- One person's days.
create temp table person as select pg_temp.read(format('select public.viewer_person(%L, ''month'')', tests.uid('sales'))) as v;
select is((select (v #>> '{days,0,day}')::date from person), pg_temp.day(0), 'newest day first');
select is((select v #> '{days,0}' from person) - 'in',
  jsonb_build_object('day', pg_temp.day(0), 'state', 'in', 'out', null, 'lateMinutes', 20, 'sales', 135), 'one day');
select is((select (v ->> 'absent')::int from person), (extract(day from pg_temp.day(0)) - 1)::int,
  'every earlier day of the month without a time in is absent');
select is((select array_agg(k order by k) from person, jsonb_object_keys(v) k),
  array['absent', 'count', 'days', 'daysIn', 'from', 'late', 'name', 'sales', 'to', 'today'], 'and nothing else is sent');
select ok(((select v::text from staff) || (select v::text from person)) !~ '(secret|lat"|lng|location|rate|flag)',
  'no place, note or pay in what is sent');

-- ---- Sales today, as they happen ---------------------------------------------------------------------
create temp table live as select pg_temp.read('select public.viewer_sales()') as v;
select is((select (v ->> 'count')::int from live), 2, 'two sales today: not the voided one, not the return');
select is((select jsonb_agg(l - 'at' order by l ->> 'name', (l ->> 'amount')::numeric) from live, jsonb_array_elements(v -> 'lines') l),
  '[{"name": "Sales", "amount": -45}, {"name": "Sales", "amount": 180}, {"name": "Special", "amount": 300}]'::jsonb,
  'a line is a name, a time and an amount; a return counts against who made the sale');
select is((select sum((l ->> 'amount')::numeric) from live, jsonb_array_elements(v -> 'lines') l), 435::numeric, 'the lines add up to the store');
select is((select v ->> 'more' from live), 'false', 'that is all of them');
select is((select array_agg(k order by k) from live, jsonb_object_keys(v) k), array['count', 'lines', 'more', 'stamp', 'today'],
  'and nothing else is sent');
select is(pg_temp.read(format('select public.viewer_sales(50, %L)', (select v ->> 'stamp' from live))),
  (select jsonb_build_object('stamp', v ->> 'stamp') from live), 'nothing new: only the stamp');
select is((select jsonb_array_length(v -> 'lines') || (v ->> 'more') from pg_temp.read('select public.viewer_sales(2)') v), '2true', 'the newest two, and more');
update public.sales set status = 'voided', voided_at = now() where id = '00000000-0000-4000-8000-000000000602';
select is((select (v ->> 'count')::int from pg_temp.read(format('select public.viewer_sales(50, %L)', (select v ->> 'stamp' from live))) v), 1,
  'a void is news: the line is gone');
update public.sales set status = 'completed', voided_at = null where id = '00000000-0000-4000-8000-000000000602';
select is(tests.message('viewer', format('select public.viewer_sales(%s)', n)), 'invalid_input', 'no list of ' || n)
from unnest(array['0', '1001', 'null']) as n;

-- ---- Stock --------------------------------------------------------------------------------------------
-- Chips 50 and Rice 50 are enough: no "Low stock at".
insert into public.products (branch_id, sku, name, category_id, unit, sell_price, stock_qty, reorder_level, active)
select 'tmain', sku, sku, '00000000-0000-4000-8000-0000000000c1', unit, 10, qty, level, active
from (values ('LOW-A', 'pack', 8, 10, true), ('LOW-B', 'kg', 1.5, 10, true), ('EDGE', 'pc', 10, 10, true), ('OUT', 'pc', 0, 0, true),
  ('MINUS', 'pc', -2, 5, true), ('OFF', 'pc', 0, 5, false)) as t (sku, unit, qty, level, active);
create temp table stock as select pg_temp.read('select public.viewer_stock()') as v;
select is((select v - 'lowOrOut' - 'rest' from stock), '{"enough": 2, "low": 3, "out": 2}'::jsonb, 'enough, low, out; inactive ones are not counted');
select is((select jsonb_agg(l ->> 'name' order by n) from stock, jsonb_array_elements(v -> 'lowOrOut') with ordinality as t (l, n)),
  '["MINUS", "OUT", "LOW-B", "LOW-A", "EDGE"]'::jsonb, 'out first, then the lowest');
select is((select v #> '{lowOrOut,2}' from stock), '{"name": "LOW-B", "unit": "kg", "qty": 1.5, "state": "low"}'::jsonb, 'one line, without price or cost');
select is((select v -> 'rest' from stock), '[{"name": "Chips", "unit": "pack", "qty": 50}, {"name": "Rice", "unit": "kg", "qty": 50}]'::jsonb, 'the rest by name');
select is((pg_temp.read($$select public.viewer_store('today')$$) ->> 'lowOrOut')::int, 5, 'Store says the same number');

-- ---- Not staff: the Admin cannot give them days ----------------------------------------------------------
update public.branches set features = features || '{"ownClockIn": true}' where id = 'tmain';
create temp table not_staff (name text, call text, answer text);
insert into not_staff values
  ('an absent mark', $$select public.mark_attendance_day(%L, current_date - 3, 'absent', 'Reason')$$, 'not_found'),
  ('a rest mark', $$select public.mark_attendance_day(%L, current_date - 3, 'rest', 'Reason')$$, 'not_found'),
  ('a cleared day', $$select public.mark_attendance_day(%L, current_date - 3, 'clear', 'Reason')$$, 'not_found'),
  ('a fixed day', $$select public.fix_attendance(%L, current_date - 3, '08:00', '18:00', 'Reason')$$, 'not_found'),
  ('a rest weekday', $$select public.set_rest_weekday(%L, 3::smallint)$$, 'not_found'),
  ('an own clock-in time', $$select public.set_own_clock_in(%L, '09:00')$$, 'invalid_input');
select is(tests.message('owner', format(call, tests.uid('viewer'))), answer, 'refused for the viewer: ' || name) from not_staff;
select is(tests.message('owner', format(call, tests.uid('special'))), 'ok', 'still works for staff: ' || name) from not_staff;
select is((select count(*) from public.attendance where user_id = tests.uid('viewer')), 0::bigint, 'the viewer has no day');

select * from finish();
rollback;
