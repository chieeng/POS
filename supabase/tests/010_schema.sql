-- Structure-level guarantees (SRS 6.2, SEC-01, SEC-07, SEC-09): RLS on every table, nothing
-- for anon, append-only audit log, safe functions, constraints, storage only for product photos.
begin;
select * from no_plan();
select tests.fixture();

-- ---- RLS on every table ------------------------------------------------------------------
select is(
  (
    select count(*)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
  ),
  0::bigint,
  'every table in public has Row Level Security enabled'
);

select tables_are(
  'public',
  array['branches', 'profiles', 'devices', 'audit_logs', 'backup_log', 'categories', 'suppliers', 'products', 'price_changes', 'approval_requests', 'product_costs', 'stock_receipts', 'stock_receipt_items', 'stock_movements', 'stock_adjustments', 'stock_counts', 'stock_count_items', 'drawer_sessions', 'drawer_entries', 'payment_accounts', 'sales', 'sale_items', 'sale_payments', 'discounts', 'deals', 'returns', 'attendance', 'sale_corrections', 'customers', 'credit_ledger', 'pay_rates', 'cash_advances', 'payroll_runs', 'payslips', 'payslip_lines', 'work_places'],
  'public holds exactly the expected tables'
);

-- ---- Nothing for anon --------------------------------------------------------------------
select is(
  (
    select count(*)
    from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'PUBLIC')
  ),
  0::bigint,
  'anon has no privilege on any table in public'
);

select is(
  (
    select count(*)
    from information_schema.role_column_grants
    where table_schema = 'public' and grantee in ('anon', 'PUBLIC')
  ),
  0::bigint,
  'anon has no column privilege in public'
);

select is(
  (select count(*) from pg_policies where schemaname = 'public' and 'anon' = any (roles)),
  0::bigint,
  'no policy in public applies to anon'
);

select is(
  (select count(*) from pg_policies where schemaname = 'public' and 'public' = any (roles)),
  0::bigint,
  'no policy in public applies to every role'
);

select is(
  (
    select coalesce(string_agg(n.nspname || '.' || p.proname, ' '), '')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and (has_function_privilege('anon', p.oid, 'execute'))
  ),
  'public.heartbeat',
  'anon can execute no function in public or private but heartbeat()'
);

-- ---- What a signed-in user is granted -----------------------------------------------------
select is(
  (
    select coalesce(string_agg(table_name || ':' || privilege_type, ' ' order by table_name, privilege_type), '')
    from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'authenticated'
  ),
  'approval_requests:SELECT attendance:SELECT audit_logs:SELECT backup_log:SELECT branches:SELECT cash_advances:SELECT categories:SELECT deals:SELECT devices:SELECT discounts:SELECT drawer_entries:SELECT drawer_sessions:SELECT pay_rates:SELECT payment_accounts:SELECT payroll_runs:SELECT payslip_lines:SELECT payslips:SELECT price_changes:SELECT product_costs:SELECT products:SELECT profiles:SELECT returns:SELECT sale_corrections:SELECT sale_items:SELECT sale_payments:SELECT sales:SELECT stock_adjustments:SELECT stock_count_items:SELECT stock_counts:SELECT stock_movements:SELECT stock_receipt_items:SELECT stock_receipts:SELECT suppliers:SELECT work_places:SELECT',
  'authenticated has table-wide SELECT on thirty-four tables and nothing else'
);

select is(
  (
    select string_agg(column_name || ':' || privilege_type, ' ' order by column_name, privilege_type)
    from information_schema.role_column_grants
    where table_schema = 'public' and table_name = 'devices' and grantee = 'authenticated'
      and privilege_type <> 'SELECT'
  ),
  'device_tag:INSERT device_tag:UPDATE label:INSERT label:UPDATE user_id:INSERT user_id:UPDATE',
  'authenticated writes devices column by column: never last_seen_at or push_subscription'
);

select is(
  (
    select string_agg(p.proname, ' ' order by p.proname)
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
  ),
  'add_cash_advance add_payslip_line adjust_stock attendance_first_days attendance_today cancel_cash_advance clock_in clock_out close_drawer complete_sale correct_sale correct_stock_in create_category create_customer create_deal create_discount create_payment_account create_payroll_run create_product create_supplier credit_customer credit_customers credit_summary decide_approval delete_payroll_draft drawer_expected_cash drawer_sale_list drawer_sales drawer_today finalize_payroll_run fix_attendance give_credit_refund mark_attendance_day mark_payslip_paid my_attendance my_vale open_drawer owner_needs_a_look owner_report owner_stock_value payroll_pending_fixes preview_sale_correction product_stock_history recalculate_payroll_run record_account_event record_credit_payment record_drawer_entry record_product_export record_sign_in record_stock_in remove_payslip_line reopen_drawer reopen_payroll_run report_unsent request_attendance_fix request_credit_over_limit request_credit_refund request_product_change request_sale_correction request_sale_return request_sale_void request_stock_adjustment request_stock_in_correction resolve_unsent resolved_unsent return_sale sale_detail sales_history save_work_place session_unused set_daily_rate set_feature set_own_clock_in set_person_place set_product_photo set_rest_weekday sheet_status submit_stock_count undo_payslip_paid update_branch_settings update_category update_customer update_deal update_discount update_payment_account update_product update_supplier viewer_person viewer_sales viewer_staff viewer_stock viewer_store void_sale withdraw_request',
  'only the API functions in public are callable by a signed-in user'
);

select is(
  (
    select string_agg(table_name || ':' || privilege_type, ' ' order by table_name, privilege_type)
    from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'service_role'
  ),
  'audit_logs:INSERT audit_logs:SELECT'
    || ' branches:DELETE branches:INSERT branches:SELECT branches:UPDATE'
    || ' devices:DELETE devices:INSERT devices:SELECT devices:UPDATE'
    || ' profiles:DELETE profiles:INSERT profiles:SELECT profiles:UPDATE',
  'the service role is granted explicitly, and only what the server code needs'
);

select is(
  (select string_agg(tablename, ' ' order by tablename) from pg_tables where schemaname = 'private'),
  'daily_counts session_use sheet_files sheet_folders sheet_health sheet_rows sheet_timer',
  'private holds exactly the expected tables'
);

select is(
  (select count(*) from information_schema.role_table_grants where table_schema = 'private' and table_name like 'sheet%'
    and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')),
  0::bigint,
  'nobody reads or writes the sheet tables directly (SYS-05)'
);

select is(
  (
    select string_agg(n.nspname || '.' || p.proname, ' ' order by n.nspname, p.proname)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.proname like 'sheet\_%' and n.nspname in ('public', 'private')
      and has_function_privilege('service_role', p.oid, 'execute')
  ),
  'private.sheet_batch private.sheet_claim private.sheet_ready private.sheet_report private.sheet_sent'
    || ' public.sheet_batch public.sheet_claim public.sheet_ready public.sheet_report public.sheet_sent',
  'the server function has five sheet calls, and no way to connect another file'
);

-- Security Advisor: no SECURITY DEFINER function in an API schema is callable by a client.
select is(
  (
    select coalesce(string_agg(p.proname, ' '), '')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and (
        has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute')
      )
  ),
  '',
  'no SECURITY DEFINER function in public is executable by anon or authenticated'
);

select is(
  has_function_privilege('authenticated', 'private.record_sign_in(text)', 'execute')
    and not has_function_privilege('anon', 'private.record_sign_in(text)', 'execute'),
  true,
  'the privileged part of record_sign_in is callable by a signed-in user only'
);

select is(
  has_function_privilege('authenticated', 'private.record_account_event(text, text)', 'execute')
    and not has_function_privilege('anon', 'private.record_account_event(text, text)', 'execute'),
  true,
  'the privileged part of record_account_event is callable by a signed-in user only'
);

-- ---- Append-only audit log (SYS-03, NFR-05) -----------------------------------------------
select is(
  (
    select count(*)
    from information_schema.role_table_grants
    where table_schema = 'public' and table_name = 'audit_logs'
      and grantee in ('anon', 'authenticated', 'service_role')
      and privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE')
  ),
  0::bigint,
  'no API role may UPDATE, DELETE or TRUNCATE audit_logs'
);

-- ---- Functions (SRS 6.2) -----------------------------------------------------------------
select is(
  (
    select coalesce(string_agg(p.proname, ' '), '')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.prosecdef
      and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
  ),
  '',
  'every SECURITY DEFINER function sets a fixed search_path'
);

select is(
  (
    select coalesce(string_agg(p.proname, ' '), '')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'admin\_%'
      and (
        has_function_privilege('authenticated', p.oid, 'execute')
        or not has_function_privilege('service_role', p.oid, 'execute')
      )
  ),
  '',
  'admin_* functions are executable by the service role only'
);

select is(
  (
    select coalesce(string_agg(p.proname, ' '), '')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in ('end_sessions', 'owner_branch', 'require_adjustment_direction', 'valid_device_tag')
      and has_function_privilege('authenticated', p.oid, 'execute')
  ),
  '',
  'internal helpers are not executable by a signed-in user'
);

-- ---- Constraints (SEC-07) ----------------------------------------------------------------
select is(
  tests.run('service', $$update public.profiles set role = 'admin' where id = tests.uid('sales')$$),
  '23514',
  'a role this system does not have is rejected'
);

select is(
  tests.run('service', format($$update public.profiles set user_code = %L where id = tests.uid('sales')$$, code)),
  '23514',
  'user code ' || quote_literal(code) || ' is rejected'
)
from unnest(array['', 'J', 'TOOLONG7', 'J-R', 'J R', 'jr']) as code;

select is(
  tests.run('service', $$update public.profiles set user_code = 'OW' where id = tests.uid('sales')$$),
  '23505',
  'a user code is unique inside a branch'
);

select is(
  tests.run('service', $$update public.profiles set user_code = 'S9' where id = tests.uid('sales')$$),
  'ok 1',
  'the same user code may exist in another branch'
);

select is(
  tests.run('service', $$update public.profiles set display_name = '  ' where id = tests.uid('sales')$$),
  '23514',
  'an empty name is rejected'
);

select throws_ok(
  $$delete from auth.users where id = tests.uid('former')$$,
  '23503',
  null,
  'an account with a profile cannot be hard-deleted (AUTH-02)'
);

select throws_ok(
  $$delete from public.profiles where id = tests.uid('sales')$$,
  '23503',
  null,
  'a profile that devices or audit rows point to cannot be hard-deleted (AUTH-02)'
);

-- ---- Storage: only the product photo bucket (SEC-09; 150_product_photos.sql tests it) -----
select is(
  (select string_agg(id, ',') from storage.buckets),
  'product-images',
  'the only storage bucket is product-images'
);

select is(
  (select string_agg(policyname || ':' || cmd, ' ' order by policyname) from pg_policies
   where schemaname = 'storage' and tablename = 'objects'),
  'product_images_delete:DELETE product_images_insert:INSERT product_images_select:SELECT',
  'storage.objects has only the product photo policies, and no update'
);

select is(
  (select relrowsecurity from pg_class where oid = 'storage.objects'::regclass),
  true,
  'storage.objects has Row Level Security enabled'
);

select is(
  tests.rows(caller, 'select * from storage.objects'),
  0::bigint,
  caller || ' reads nothing from an empty storage'
)
from unnest(tests.everyone()) as caller;

select * from finish();
rollback;
