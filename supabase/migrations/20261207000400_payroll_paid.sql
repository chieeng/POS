-- Payroll, part 4 of 5 (SRS PAY-07, PAY-08; docs/PLAN-AFTER-GO-LIVE.md section 5): marking each
-- payslip paid, and staff reading their own finalized payslips. Behind the "Payroll" switch.
-- Additive only: five nullable columns on payslips, new functions, and new read policies.
--
--   mark_payslip_paid   PAY-07: a finalized payslip is marked paid with the day, the method
--                       (cash or GCash) and a reference (required for GCash). Audit-logged.
--                       Paying out of the cash drawer is not part of this: the SRS doesn't say
--                       salaries come from the drawer, so the drawer is not touched.
--   undo_payslip_paid   a wrong mark is taken back, with a reason. Audit-logged.
--   reopen_payroll_run  now refused while a payslip of the run is marked paid ('has_paid').
--   staff policies      PAY-08: Sales and Special Sales read their own payslips (and its lines
--                       and the run's dates) once the run is finalized, while Payroll is ON.

alter table public.payslips
  add column paid_on date,
  add column paid_method text check (paid_method in ('cash', 'gcash')),
  add column paid_reference text check (char_length(paid_reference) between 1 and 100),
  add column paid_at timestamptz,
  add column paid_by uuid references auth.users (id),
  add constraint payslips_paid_together check (
    (paid_at is null) = (paid_on is null) and (paid_at is null) = (paid_method is null)
    and (paid_at is null) = (paid_by is null)),
  add constraint payslips_gcash_reference check (paid_method is distinct from 'gcash' or paid_reference is not null);

-- ---- Mark paid, undo -----------------------------------------------------------------------------
create function private.mark_payslip_paid(p_payslip uuid, p_paid_on date, p_method text, p_reference text,
  p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_reference text := nullif(btrim(coalesce(p_reference, '')), '');
  v_slip public.payslips;
  v_run public.payroll_runs;
begin
  if p_method is null or p_method not in ('cash', 'gcash') or p_paid_on is null
    or p_paid_on > private.manila_today()
    or (p_method = 'gcash' and v_reference is null) or char_length(v_reference) > 100 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_slip from public.payslips s where s.id = p_payslip and s.branch_id = v_branch for update;
  if v_slip.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_run from public.payroll_runs r where r.id = v_slip.run_id;
  if v_run.status <> 'finalized' then
    raise exception 'not_finalized' using errcode = 'P0001';
  end if;
  if v_slip.paid_at is not null then
    raise exception 'already_paid' using errcode = 'P0001';
  end if;
  if v_slip.net <= 0 then
    raise exception 'nothing_to_pay' using errcode = 'P0001';
  end if;
  if p_paid_on < v_run.period_start then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.payslips s
  set paid_on = p_paid_on, paid_method = p_method, paid_reference = v_reference, paid_at = now(),
    paid_by = (select auth.uid())
  where s.id = p_payslip;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (v_branch, 'payroll.paid', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payslip', p_payslip::text, jsonb_build_object('name', v_slip.user_name, 'net', v_slip.net,
      'paidOn', p_paid_on, 'method', p_method, 'reference', v_reference,
      'start', v_run.period_start, 'end', v_run.period_end));
end;
$$;

create function private.undo_payslip_paid(p_payslip uuid, p_reason text, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_slip public.payslips;
  v_run public.payroll_runs;
begin
  if char_length(v_reason) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_slip from public.payslips s where s.id = p_payslip and s.branch_id = v_branch for update;
  if v_slip.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_slip.paid_at is null then
    raise exception 'not_paid' using errcode = 'P0001';
  end if;
  select * into v_run from public.payroll_runs r where r.id = v_slip.run_id;
  update public.payslips s
  set paid_on = null, paid_method = null, paid_reference = null, paid_at = null, paid_by = null
  where s.id = p_payslip;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (v_branch, 'payroll.paidUndo', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payslip', p_payslip::text, jsonb_build_object('name', v_slip.user_name, 'net', v_slip.net,
      'paidOn', v_slip.paid_on, 'method', v_slip.paid_method, 'reference', v_slip.paid_reference,
      'start', v_run.period_start, 'end', v_run.period_end),
    jsonb_build_object('paid', false), v_reason);
end;
$$;

-- Part 3's reopen, now refused while a payslip of the run is marked paid: undo the marks first.
create or replace function private.reopen_payroll_run(p_run uuid, p_reason text, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_run public.payroll_runs;
begin
  if char_length(v_reason) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_run from public.payroll_runs r where r.id = p_run and r.branch_id = v_branch for update;
  if v_run.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_run.status <> 'finalized' then
    raise exception 'not_finalized' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payroll_runs r where r.branch_id = v_branch and r.status = 'draft') then
    raise exception 'draft_exists' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payslips s where s.run_id = p_run and s.paid_at is not null) then
    raise exception 'has_paid' using errcode = 'P0001';
  end if;
  update public.payroll_runs r set status = 'draft', finalized_at = null, finalized_by = null
  where r.id = p_run;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (v_branch, 'payroll.runReopen', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', p_run::text,
    jsonb_build_object('start', v_run.period_start, 'end', v_run.period_end, 'finalizedAt', v_run.finalized_at),
    jsonb_build_object('status', 'draft'), v_reason);
end;
$$;

-- ---- Staff read their own finalized payslips (PAY-08) --------------------------------------------
-- These look past Row Level Security on purpose (security definer), so the policies below don't
-- refer to each other's tables (which would loop).
create function private.own_finalized_run(p_run uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.payroll_runs r join public.payslips s on s.run_id = r.id
    where r.id = p_run and r.status = 'finalized' and s.user_id = (select auth.uid()));
$$;

create function private.own_finalized_payslip(p_payslip uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.payslips s join public.payroll_runs r on r.id = s.run_id
    where s.id = p_payslip and r.status = 'finalized' and s.user_id = (select auth.uid()));
$$;

revoke execute on function private.own_finalized_run(uuid), private.own_finalized_payslip(uuid)
  from public, anon;
grant execute on function private.own_finalized_run(uuid), private.own_finalized_payslip(uuid)
  to authenticated;

create policy payroll_runs_select_own on public.payroll_runs
  for select to authenticated
  using (branch_id = (select private.current_branch()) and status = 'finalized'
    and (select private.feature_on(branch_id, 'payroll')) and private.own_finalized_run(id));
create policy payslips_select_own on public.payslips
  for select to authenticated
  using (user_id = (select auth.uid()) and branch_id = (select private.current_branch())
    and (select private.feature_on(branch_id, 'payroll')) and private.own_finalized_payslip(id));
create policy payslip_lines_select_own on public.payslip_lines
  for select to authenticated
  using (branch_id = (select private.current_branch())
    and (select private.feature_on(branch_id, 'payroll')) and private.own_finalized_payslip(payslip_id));

-- ---- Public wrappers -----------------------------------------------------------------------------
create function public.mark_payslip_paid(p_payslip uuid, p_paid_on date, p_method text, p_reference text,
  p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.mark_payslip_paid(p_payslip, p_paid_on, p_method, p_reference, p_device_tag); $$;

create function public.undo_payslip_paid(p_payslip uuid, p_reason text, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.undo_payslip_paid(p_payslip, p_reason, p_device_tag); $$;

revoke execute on function private.mark_payslip_paid(uuid, date, text, text, text) from public, anon;
grant execute on function private.mark_payslip_paid(uuid, date, text, text, text) to authenticated;
revoke execute on function private.undo_payslip_paid(uuid, text, text) from public, anon;
grant execute on function private.undo_payslip_paid(uuid, text, text) to authenticated;
revoke execute on function public.mark_payslip_paid(uuid, date, text, text, text) from public, anon;
grant execute on function public.mark_payslip_paid(uuid, date, text, text, text) to authenticated;
revoke execute on function public.undo_payslip_paid(uuid, text, text) from public, anon;
grant execute on function public.undo_payslip_paid(uuid, text, text) to authenticated;
