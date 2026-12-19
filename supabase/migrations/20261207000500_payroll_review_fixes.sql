-- Payroll, after the review of Dec 19, 2026 (SRS PAY-04, PAY-06). Additive only: one nullable
-- column and new versions of functions from parts 2, 3 and 4.
--
--   payslip_totals       a vale never takes more than the pay: each advance takes what is left
--                        after the late deduction, the additions and the Owner's own deductions,
--                        the oldest advance first. The rest stays owed for the next run. Before,
--                        a payslip smaller than the vale went below zero and the whole vale
--                        counted as paid back, so the store lost the difference.
--   draft_payslips       a run that was finalized once and reopened keeps the daily rates it was
--                        finished with; only someone with no rate then gets today's. To use
--                        today's rates, the Owner deletes the draft and starts the run again.
--   advance_balances     what is still owed of each advance, for the Owner's Payroll page.
--   attendance lock,     wait for a finalize or a reopen under way in another tab, so a day is
--   mark paid, undo      never changed, nor a payslip marked, behind its back.

alter table public.payroll_runs add column reopened_at timestamptz;

-- Adds up a payslip's lines and works out its net; the advance lines are worked out here, as they
-- depend on what the other lines leave.
create or replace function private.payslip_totals(p_payslip uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slip public.payslips;
  v_run public.payroll_runs;
  v_adv record;
  v_room numeric;
  v_take numeric(12, 2);
begin
  select * into v_slip from public.payslips s where s.id = p_payslip;
  select * into v_run from public.payroll_runs r where r.id = v_slip.run_id;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;

  delete from public.payslip_lines l where l.payslip_id = p_payslip and l.category = 'advance';
  select v_slip.gross - v_slip.late_deduction
      + coalesce(sum(case l.kind when 'addition' then l.amount else -l.amount end), 0)
    into v_room from public.payslip_lines l where l.payslip_id = p_payslip;
  for v_adv in
    select a.id, a.per_run, a.note, private.advance_left(a.id) as left_amount
    from public.cash_advances a
    where a.user_id = v_slip.user_id and a.branch_id = v_slip.branch_id and a.cancelled_at is null
      and a.given_on <= v_run.period_end
    order by a.given_on, a.created_at, a.id
  loop
    v_take := least(v_adv.left_amount, coalesce(v_adv.per_run, v_adv.left_amount), v_room);
    if v_take > 0 then
      insert into public.payslip_lines (payslip_id, branch_id, kind, category, amount, note, advance_id)
      values (p_payslip, v_slip.branch_id, 'deduction', 'advance', v_take, v_adv.note, v_adv.id);
      v_room := v_room - v_take;
    end if;
  end loop;

  update public.payslips s
  set additions = t.additions, deductions = t.deductions,
    net = s.gross - s.late_deduction + t.additions - t.deductions
  from (
    select coalesce(sum(l.amount) filter (where l.kind = 'addition'), 0) as additions,
      coalesce(sum(l.amount) filter (where l.kind = 'deduction'), 0) as deductions
    from public.payslip_lines l where l.payslip_id = p_payslip
  ) t
  where s.id = p_payslip;
end;
$$;

-- Part 2's draft; the rate of a reopened run and the advances are what changed.
create or replace function private.draft_payslips(p_run uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_person record;
  v_slip uuid;
begin
  select * into v_run from public.payroll_runs r where r.id = p_run for update;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;

  for v_person in
    select pr.id, pr.display_name, pr.role, rate.daily_rate,
      coalesce(d.whole_days, 0) as whole_days, coalesce(d.half_days, 0) as half_days,
      coalesce(d.day_credit, 0) as day_credit, coalesce(d.open_days, 0) as open_days,
      coalesce(d.late_days, 0) as late_days, coalesce(d.late_minutes, 0) as late_minutes,
      coalesce(d.overtime_minutes, 0) as overtime_minutes,
      coalesce(d.late_flat, 0) as late_flat, coalesce(d.late_by_minutes, 0) as late_by_minutes
    from public.profiles pr
    left join public.pay_rates rt on rt.user_id = pr.id
    left join public.payslips old on old.run_id = p_run and old.user_id = pr.id
    cross join lateral (select case when v_run.reopened_at is not null
      then coalesce(old.daily_rate, rt.daily_rate) else rt.daily_rate end as daily_rate) rate
    left join lateral (
      select
        count(*) filter (where a.out_at is not null and a.day_credit = 1) as whole_days,
        count(*) filter (where a.out_at is not null and a.day_credit = 0.5) as half_days,
        coalesce(sum(a.day_credit) filter (where a.out_at is not null), 0) as day_credit,
        count(*) filter (where a.out_at is null) as open_days,
        count(*) filter (where a.out_at is not null and a.late_minutes > 0) as late_days,
        coalesce(sum(a.late_minutes) filter (where a.out_at is not null), 0) as late_minutes,
        coalesce(sum(a.overtime_minutes) filter (where a.out_at is not null), 0) as overtime_minutes,
        coalesce(sum((a.rules ->> 'lateFlat')::numeric) filter (where a.out_at is not null
          and a.late_minutes > 0 and a.rules ->> 'lateRule' = 'flat'), 0) as late_flat,
        coalesce(sum(round(rate.daily_rate / nullif((a.rules ->> 'paidMinutesPerDay')::numeric, 0)
          * a.late_minutes, 2)) filter (where a.out_at is not null and a.late_minutes > 0
          and a.rules ->> 'lateRule' = 'minutes'), 0) as late_by_minutes
      from public.attendance a
      where a.user_id = pr.id and a.kind = 'worked'
        and a.work_date between v_run.period_start and v_run.period_end
    ) d on true
    where pr.branch_id = v_run.branch_id and pr.role in ('sales', 'special_sales')
      and (pr.active or coalesce(d.day_credit, 0) > 0 or coalesce(d.open_days, 0) > 0)
  loop
    insert into public.payslips (run_id, branch_id, user_id, user_name, role, daily_rate, whole_days,
      half_days, day_credit, open_days, late_days, late_minutes, overtime_minutes, gross, late_deduction)
    values (p_run, v_run.branch_id, v_person.id, v_person.display_name, v_person.role, v_person.daily_rate,
      v_person.whole_days, v_person.half_days, v_person.day_credit, v_person.open_days, v_person.late_days,
      v_person.late_minutes, v_person.overtime_minutes,
      coalesce(round(v_person.daily_rate * v_person.day_credit, 2), 0),
      v_person.late_flat + v_person.late_by_minutes)
    on conflict (run_id, user_id) do update
      set user_name = excluded.user_name, role = excluded.role, daily_rate = excluded.daily_rate,
        whole_days = excluded.whole_days, half_days = excluded.half_days, day_credit = excluded.day_credit,
        open_days = excluded.open_days, late_days = excluded.late_days, late_minutes = excluded.late_minutes,
        overtime_minutes = excluded.overtime_minutes, gross = excluded.gross,
        late_deduction = excluded.late_deduction
    returning id into v_slip;

    perform private.payslip_totals(v_slip);
  end loop;

  -- Someone no longer in the run (role changed, nothing worked, inactive): their draft payslip
  -- goes, unless the Owner added lines to it (part 3).
  delete from public.payslips s
  where s.run_id = p_run
    and not exists (
      select 1 from public.profiles pr where pr.id = s.user_id and pr.branch_id = v_run.branch_id
        and pr.role in ('sales', 'special_sales')
        and (pr.active or exists (select 1 from public.attendance a where a.user_id = pr.id and a.kind = 'worked'
          and a.work_date between v_run.period_start and v_run.period_end))
    )
    and not exists (select 1 from public.payslip_lines l where l.payslip_id = s.id and l.category <> 'advance');

  update public.payroll_runs r set calculated_at = now() where r.id = p_run;
end;
$$;

-- Part 4's reopen, which now keeps when it happened.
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
  update public.payroll_runs r set status = 'draft', finalized_at = null, finalized_by = null,
    reopened_at = now()
  where r.id = p_run;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (v_branch, 'payroll.runReopen', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', p_run::text,
    jsonb_build_object('start', v_run.period_start, 'end', v_run.period_end, 'finalizedAt', v_run.finalized_at),
    jsonb_build_object('status', 'draft'), v_reason);
end;
$$;

-- Part 4's mark and undo: the run is locked first, in the order a reopen takes them.
create or replace function private.mark_payslip_paid(p_payslip uuid, p_paid_on date, p_method text, p_reference text,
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
  perform 1 from public.payroll_runs r
  where r.id = (select s.run_id from public.payslips s where s.id = p_payslip and s.branch_id = v_branch) for update;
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

create or replace function private.undo_payslip_paid(p_payslip uuid, p_reason text, p_device_tag text default null)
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
  perform 1 from public.payroll_runs r
  where r.id = (select s.run_id from public.payslips s where s.id = p_payslip and s.branch_id = v_branch) for update;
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

-- Part 3's lock. A finalize under way holds its run; the day waits for it and then sees its answer.
create or replace function private.attendance_payroll_lock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run record;
begin
  for v_run in
    select r.status from public.payroll_runs r
    where (tg_op in ('UPDATE', 'DELETE') and r.branch_id = old.branch_id
        and old.work_date between r.period_start and r.period_end)
      or (tg_op in ('INSERT', 'UPDATE') and r.branch_id = new.branch_id
        and new.work_date between r.period_start and r.period_end)
    for share
  loop
    if v_run.status = 'finalized' then
      raise exception 'payroll_locked' using errcode = 'P0001';
    end if;
  end loop;
  return coalesce(new, old);
end;
$$;

-- What is left of each advance not cancelled (PAY-04). Owner only, while Payroll is ON.
create function private.advance_balances()
returns table (id uuid, left_amount numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
begin
  return query select a.id, private.advance_left(a.id) from public.cash_advances a
    where a.branch_id = v_branch and a.cancelled_at is null;
end;
$$;

create function public.advance_balances()
returns table (id uuid, left_amount numeric)
language sql
stable
security invoker
set search_path = ''
as $$ select * from private.advance_balances(); $$;

revoke execute on function private.advance_balances() from public, anon;
grant execute on function private.advance_balances() to authenticated;
revoke execute on function public.advance_balances() from public, anon;
grant execute on function public.advance_balances() to authenticated;
