-- Refused offline items have a way out (the review of Dec 19, 2026, A4): the Owner marks one
-- resolved with a reason, it is audit-logged once, and the phone is told to forget it.
begin;
select * from no_plan();
select tests.fixture();

create function pg_temp.item(p_n int) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-0000000007' || lpad(p_n::text, 2, '0'))::uuid;
$$;
create function pg_temp.asked(p_caller text, p_ids uuid[]) returns uuid[] language plpgsql as $$
declare
  v uuid[];
begin
  perform tests.as(p_caller);
  v := public.resolved_unsent(p_ids);
  perform tests.as_admin();
  return v;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;

select is(
  tests.run('sales', format('select public.report_unsent(%L, %L, %L, now(), %L::jsonb, %L)',
    pg_temp.item(1), 'sale', 'A product in this sale no longer exists.', '{"total": 45}', 'A1B2')),
  'ok 1', 'a phone reports a refused sale');

select is(
  tests.run(caller, format('select public.resolve_unsent(%L, %L)', pg_temp.item(1), 'x')),
  '42501', caller || ' cannot resolve it')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'sales', 'special']) as caller;
select is(
  tests.run('owner', format('select public.resolve_unsent(%L, %L)', pg_temp.item(1), '  ')),
  '22023', 'a reason is needed');
select is(
  tests.message('owner', format('select public.resolve_unsent(%L, %L)', pg_temp.item(9), 'x')),
  'not_found', 'only something that was reported');
select is(pg_temp.asked('sales', array[pg_temp.item(1)]), '{}'::uuid[], 'not resolved: the phone keeps it');

select is(
  tests.run('owner', format('select public.resolve_unsent(%L, %L, %L)', pg_temp.item(1), 'Entered by hand', 'OWN1')),
  'ok 1', 'the Owner resolves it');
select is(
  tests.run('owner', format('select public.resolve_unsent(%L, %L)', pg_temp.item(1), 'Again')),
  'ok 1', 'a second tap is harmless');
select is(
  (select jsonb_agg(jsonb_build_object('by', a.actor_id = tests.uid('owner'), 'why', a.reason, 'type', a.target_type,
     'kind', a.after ->> 'kind', 'madeBy', a.after ->> 'madeBy' = tests.uid('sales')::text, 'device', a.device_tag))
   from public.audit_logs a where a.action = 'outbox.resolved'),
  '[{"by": true, "why": "Entered by hand", "type": "sale", "kind": "sale", "madeBy": true, "device": "OWN1"}]'::jsonb,
  'audit-logged once, with the reason');
select is(
  (select count(*) from public.audit_logs where action = 'outbox.rejected'), 1::bigint,
  'the report itself stays');

select is(
  pg_temp.asked('sales', array[pg_temp.item(1), pg_temp.item(2)]), array[pg_temp.item(1)],
  'the phone is told which of its items to forget');
select is(
  tests.run(caller, format('select public.resolved_unsent(array[%L]::uuid[])', pg_temp.item(1))),
  '42501', caller || ' cannot ask')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out']) as caller;

-- Staff tried again and it worked, before the Owner got to it.
select is(
  tests.run('sales', format('select public.report_unsent(%L, %L, %L, now(), %L::jsonb)',
    pg_temp.item(3), 'sale', 'Refused.', '{"total": 45}')),
  'ok 1', 'another refused sale');
insert into public.sales (id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag, subtotal, total, created_at)
values (pg_temp.item(3), 'tmain', 'S1-20261219-A1B2-1', tests.uid('sales'), 'Sales', 'A1B2', 45, 45, now());
select is(
  tests.message('owner', format('select public.resolve_unsent(%L, %L)', pg_temp.item(3), 'x')),
  'already_saved', 'a sale that was saved after all cannot be resolved, so it is not entered twice');

select * from finish();
rollback;
