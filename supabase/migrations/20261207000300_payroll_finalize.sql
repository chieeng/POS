-- Payroll, part 3 of 5 (SRS PAY-03, PAY-05, PAY-06; docs/PLAN-AFTER-GO-LIVE.md section 5):
-- the Owner's own additions and deductions, the warnings, finalizing and reopening. Behind the
-- "Payroll" switch. Additive only: new functions and one trigger on attendance that does nothing
-- until a run is finalized.
--
--   add_payslip_line      PAY-03: an addition (bonus, allowance, holiday pay, other) or a
--                         deduction (shortage, other) on a draft payslip, with an amount and a
--                         note. Cash advance lines come from the advances (part 1), never typed.
--   remove_payslip_line   takes one of the Owner's lines off a draft payslip.
--   payroll_pending_fixes PAY-05: attendance fix requests still waiting for a day in the run.
--   finalize_payroll_run  PAY-06: works the draft out once more; if anything changed since the
--                         Owner looked, nothing is finalized and the new numbers are shown
--                         ('changed'). Refused while a day is still open, a fix is waiting, or
--                         someone who worked has no daily rate. A negative net is a warning the
--                         app asks about; the server allows it.
--   reopen_payroll_run    PAY-06: Owner only, with a reason, audit-logged. Back to a draft.
--   attendance lock       a day inside a finalized run can't be changed (clock, fix, mark) until
--                         the run is reopened: 'payroll_locked'.

-- ---- The Owner's lines ---------------------------------------------------------------------------
create function private.add_payslip_line(p_payslip uuid, p_kind text, p_category text, p_amount numeric,
  p_note text, p_device_tag text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_note text := btrim(coalesce(p_note, ''));
  v_slip public.payslips;
  v_run public.payroll_runs;
  v_id uuid;
begin
  if p_kind is null or p_category is null or p_amount is null
    or not ((p_kind = 'addition' and p_category in ('bonus', 'allowance', 'holiday', 'other'))
      or (p_kind = 'deduction' and p_category in ('shortage', 'other')))
    or p_amount not between 0.01 and 1000000 or p_amount <> round(p_amount, 2)
    or char_length(v_note) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_slip from public.payslips s where s.id = p_payslip and s.branch_id = v_branch;
  if v_slip.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_run from public.payroll_runs r where r.id = v_slip.run_id for update;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;
  insert into public.payslip_lines (payslip_id, branch_id, kind, category, amount, note)
  values (p_payslip, v_branch, p_kind, p_category, p_amount, v_note)
  returning id into v_id;
  perform private.payslip_totals(p_payslip);
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (v_branch, 'payroll.lineAdd', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payslip', p_payslip::text, jsonb_build_object('name', v_slip.user_name, 'kind', p_kind,
      'category', p_category, 'amount', p_amount, 'note', v_note,
      'start', v_run.period_start, 'end', v_run.period_end));
  return v_id;
end;
$$;

create function private.remove_payslip_line(p_line uuid, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_line public.payslip_lines;
  v_slip public.payslips;
  v_run public.payroll_runs;
begin
  select * into v_line from public.payslip_lines l where l.id = p_line and l.branch_id = v_branch;
  if v_line.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_line.category = 'advance' then
    -- It comes from the advance: cancel the advance instead (part 1).
    raise exception 'advance_line' using errcode = 'P0001';
  end if;
  select * into v_slip from public.payslips s where s.id = v_line.payslip_id;
  select * into v_run from public.payroll_runs r where r.id = v_slip.run_id for update;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;
  delete from public.payslip_lines l where l.id = p_line;
  perform private.payslip_totals(v_slip.id);
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before)
  values (v_branch, 'payroll.lineRemove', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payslip', v_slip.id::text, jsonb_build_object('name', v_slip.user_name, 'kind', v_line.kind,
      'category', v_line.category, 'amount', v_line.amount, 'note', v_line.note,
      'start', v_run.period_start, 'end', v_run.period_end));
end;
$$;

-- ---- Warnings ------------------------------------------------------------------------------------
-- Attendance fix requests still waiting for a day inside the run's range.
create function private.payroll_pending_fixes(p_run uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_run public.payroll_runs;
begin
  select * into v_run from public.payroll_runs r where r.id = p_run and r.branch_id = v_branch;
  if v_run.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return (select count(*)::integer from public.approval_requests q
    where q.branch_id = v_branch and q.type = 'attendance_fix' and q.status = 'pending'
      and (q.after ->> 'workDate')::date between v_run.period_start and v_run.period_end);
end;
$$;

-- What the Owner sees of a run, to tell whether a recalculation changed anything.
create function private.payroll_snapshot(p_run uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('user', s.user_id, 'rate', s.daily_rate,
    'credit', s.day_credit, 'open', s.open_days, 'gross', s.gross, 'late', s.late_deduction,
    'additions', s.additions, 'deductions', s.deductions, 'net', s.net) order by s.user_id), '[]'::jsonb)
  from public.payslips s where s.run_id = p_run;
$$;

-- ---- Finalize and reopen -------------------------------------------------------------------------
-- p_seen_net: the total net the Owner was shown. Returns 'finalized', or 'changed' when the
-- latest attendance, rates or advances (or another screen) changed the draft: it is kept
-- recalculated and not finalized, so the Owner looks again.
create function private.finalize_payroll_run(p_run uuid, p_seen_net numeric, p_device_tag text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_run public.payroll_runs;
  v_before jsonb;
  v_net numeric;
begin
  select * into v_run from public.payroll_runs r where r.id = p_run and r.branch_id = v_branch for update;
  if v_run.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;
  -- Today can still change (a time out to come): the period has to be over.
  if v_run.period_end >= private.manila_today() then
    raise exception 'period_not_over' using errcode = 'P0001';
  end if;

  v_before := private.payroll_snapshot(p_run);
  perform private.draft_payslips(p_run);
  select coalesce(sum(s.net), 0) into v_net from public.payslips s where s.run_id = p_run;
  if private.payroll_snapshot(p_run) <> v_before or p_seen_net is null or v_net <> p_seen_net then
    return 'changed';
  end if;

  if exists (select 1 from public.payslips s where s.run_id = p_run and s.open_days > 0) then
    raise exception 'open_days' using errcode = 'P0001';
  end if;
  if private.payroll_pending_fixes(p_run) > 0 then
    raise exception 'pending_fixes' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payslips s where s.run_id = p_run and s.daily_rate is null and s.day_credit > 0) then
    raise exception 'missing_rate' using errcode = 'P0001';
  end if;

  update public.payroll_runs r set status = 'finalized', finalized_at = now(), finalized_by = (select auth.uid())
  where r.id = p_run;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (v_branch, 'payroll.runFinalize', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', p_run::text, jsonb_build_object('start', v_run.period_start, 'end', v_run.period_end,
      'people', (select count(*) from public.payslips s where s.run_id = p_run), 'net', v_net));
  return 'finalized';
end;
$$;

create function private.reopen_payroll_run(p_run uuid, p_reason text, p_device_tag text default null)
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
  update public.payroll_runs r set status = 'draft', finalized_at = null, finalized_by = null
  where r.id = p_run;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (v_branch, 'payroll.runReopen', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', p_run::text,
    jsonb_build_object('start', v_run.period_start, 'end', v_run.period_end, 'finalizedAt', v_run.finalized_at),
    jsonb_build_object('status', 'draft'), v_reason);
end;
$$;

-- ---- The attendance lock (PAY-06) ----------------------------------------------------------------
-- No finalized run: nothing is checked beyond one empty lookup, so attendance works as before.
create function private.attendance_payroll_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op in ('UPDATE', 'DELETE') and exists (select 1 from public.payroll_runs r
        where r.branch_id = old.branch_id and r.status = 'finalized'
          and old.work_date between r.period_start and r.period_end))
    or (tg_op in ('INSERT', 'UPDATE') and exists (select 1 from public.payroll_runs r
        where r.branch_id = new.branch_id and r.status = 'finalized'
          and new.work_date between r.period_start and r.period_end)) then
    raise exception 'payroll_locked' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger attendance_payroll_lock
  before insert or update or delete on public.attendance
  for each row execute function private.attendance_payroll_lock();

-- ---- Public wrappers -----------------------------------------------------------------------------
create function public.add_payslip_line(p_payslip uuid, p_kind text, p_category text, p_amount numeric,
  p_note text, p_device_tag text default null)
returns uuid
language sql
security invoker
set search_path = ''
as $$ select private.add_payslip_line(p_payslip, p_kind, p_category, p_amount, p_note, p_device_tag); $$;

create function public.remove_payslip_line(p_line uuid, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.remove_payslip_line(p_line, p_device_tag); $$;

create function public.payroll_pending_fixes(p_run uuid)
returns integer
language sql
stable
security invoker
set search_path = ''
as $$ select private.payroll_pending_fixes(p_run); $$;

create function public.finalize_payroll_run(p_run uuid, p_seen_net numeric, p_device_tag text default null)
returns text
language sql
security invoker
set search_path = ''
as $$ select private.finalize_payroll_run(p_run, p_seen_net, p_device_tag); $$;

create function public.reopen_payroll_run(p_run uuid, p_reason text, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.reopen_payroll_run(p_run, p_reason, p_device_tag); $$;

-- Internal.
revoke execute on function private.payroll_snapshot(uuid) from public, anon, authenticated;
revoke execute on function private.attendance_payroll_lock() from public, anon, authenticated;

revoke execute on function private.add_payslip_line(uuid, text, text, numeric, text, text) from public, anon;
grant execute on function private.add_payslip_line(uuid, text, text, numeric, text, text) to authenticated;
revoke execute on function private.remove_payslip_line(uuid, text) from public, anon;
grant execute on function private.remove_payslip_line(uuid, text) to authenticated;
revoke execute on function private.payroll_pending_fixes(uuid) from public, anon;
grant execute on function private.payroll_pending_fixes(uuid) to authenticated;
revoke execute on function private.finalize_payroll_run(uuid, numeric, text) from public, anon;
grant execute on function private.finalize_payroll_run(uuid, numeric, text) to authenticated;
revoke execute on function private.reopen_payroll_run(uuid, text, text) from public, anon;
grant execute on function private.reopen_payroll_run(uuid, text, text) to authenticated;

revoke execute on function public.add_payslip_line(uuid, text, text, numeric, text, text) from public, anon;
grant execute on function public.add_payslip_line(uuid, text, text, numeric, text, text) to authenticated;
revoke execute on function public.remove_payslip_line(uuid, text) from public, anon;
grant execute on function public.remove_payslip_line(uuid, text) to authenticated;
revoke execute on function public.payroll_pending_fixes(uuid) from public, anon;
grant execute on function public.payroll_pending_fixes(uuid) to authenticated;
revoke execute on function public.finalize_payroll_run(uuid, numeric, text) from public, anon;
grant execute on function public.finalize_payroll_run(uuid, numeric, text) to authenticated;
revoke execute on function public.reopen_payroll_run(uuid, text, text) from public, anon;
grant execute on function public.reopen_payroll_run(uuid, text, text) to authenticated;
