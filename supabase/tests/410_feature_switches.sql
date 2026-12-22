-- Feature switches (the owner's decision of Nov 29, 2026): every part built early is OFF until
-- the Owner turns it on; only the Owner (2-step) can; each change is audit-logged.
begin;
select * from no_plan();
select tests.fixture();

select is((select features from public.branches where id = 'tmain'), '{}'::jsonb, 'a store starts with every part off');
select is(
  (select bool_or(private.feature_on('tmain', k)) from unnest(private.feature_keys()) k),
  false, 'feature_on says off for every part');

select is(tests.run(caller, $$select public.set_feature('reports', true)$$), '42501', caller || ' cannot turn a part on')
from unnest(array['anon', 'no_profile', 'deactivated', 'signed_out', 'owner_aal1', 'sales', 'special']) as caller;

select is(tests.run('owner', $$select public.set_feature('nonsense', true)$$), '22023', 'an unknown part is refused');
select is(tests.run('owner', $$select public.set_feature('reports', null)$$), '22023', 'on or off must be given');

select is(tests.run('owner', $$select public.set_feature('reports', true, 'A1B2')$$), 'ok 1', 'the Owner turns reports on');
select is((select features from public.branches where id = 'tmain'), '{"reports": true}'::jsonb, 'only reports is on');
select is(private.feature_on('tmain', 'reports'), true, 'feature_on sees it');
select is(private.feature_on('tother', 'reports'), false, 'another store is not affected');
select is(
  (select concat_ws(' | ', action, target_id, before ->> 'reports', after ->> 'reports', device_tag)
   from public.audit_logs where action = 'branch.setFeature'),
  'branch.setFeature | tmain | false | true | A1B2', 'the change is in the audit log');

select is(tests.run('owner', $$select public.set_feature('reports', true)$$), 'ok 1', 'turning it on again');
select is((select count(*)::int from public.audit_logs where action = 'branch.setFeature'), 1, 'changes nothing and logs nothing');

select is(tests.run('owner', $$select public.set_feature('reports', false)$$), 'ok 1', 'the Owner turns it off');
select is((select features from public.branches where id = 'tmain'), '{}'::jsonb, 'back to every part off');

select is(tests.rows('sales', $$select features from public.branches where features = '{}'$$), 1::bigint,
  'staff can read the switches (screens need to know what is on)');
select is(tests.run('sales', $$update public.branches set features = '{"credit": true}'$$), '42501',
  'but cannot change them directly (refused)');

select * from finish();
rollback;
