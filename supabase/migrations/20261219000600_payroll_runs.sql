-- Payroll, part 2 of 5 (SRS PAY-01, PAY-02, PAY-04, ATT-10; docs/PLAN-AFTER-GO-LIVE.md section 5):
-- the pay run and its draft payslips, behind the "Payroll" switch. Additive only: three new tables
-- and their functions, plus cancel_cash_advance now refuses an advance already paid back.
--
--   payroll_runs    one date range (PAY-01). At most one draft per store at a time; a range that
--                   overlaps a finalized run is refused. Finalizing comes in part 3.
--   payslips        one per staff member in the run (PAY-02): Sales and Special Sales who are
--                   active, or who worked a closed day in the range. Days, the daily rate used,
--                   gross, late deduction and net are worked out here, on the server, from
--                   attendance. The rate is copied in, so a later rate change never alters it.
--   payslip_lines   additions and deductions. Part 2 writes only the cash advance lines; part 3
--                   adds the Owner's own lines (bonus, holiday pay, shortage, ...).
--
-- The pay (ATT-10, ATT-06, the owner's decisions P5 and P6):
--   day credit   only closed days count (a time out): 1 for a whole day, 0.5 for a half day,
--                as attendance kept it (an afternoon start counts as the store's setting said).
--   gross        daily rate x the sum of the day credits, to the centavo.
--   late         per closed late day, by the rule kept with that day: none; flat (that day's
--                amount); minutes (daily rate / paid minutes per day x minutes late, to the
--                centavo per day). Days still open don't count until fixed.
--   advances     each cash advance not cancelled, given on or before the run's last day, with
--                something left: all of what is left, or at most its per-run amount.
--   net          gross - late + additions - deductions. It can be negative (a warning, part 3).
--   overtime     the minutes are shown for information only; nothing is paid for them (P1).

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  branch_id text not null references public.branches (id),
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft', 'finalized')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  calculated_at timestamptz not null default now(),
  finalized_at timestamptz,
  finalized_by uuid references auth.users (id),
  check (period_start <= period_end and period_end - period_start <= 62),
  check ((status = 'finalized') = (finalized_at is not null) and (finalized_at is null) = (finalized_by is null))
);
-- One draft at a time per store.
create unique index payroll_runs_one_draft on public.payroll_runs (branch_id) where status = 'draft';
create index payroll_runs_branch_period on public.payroll_runs (branch_id, period_end);

create table public.payslips (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs (id) on delete cascade,
  branch_id text not null references public.branches (id),
  user_id uuid not null references public.profiles (id),
  user_name text not null,
  role text not null check (role in ('sales', 'special_sales')),
  -- null: the Owner has not set a rate yet (the payslip pays nothing until it is set).
  daily_rate numeric(12, 2),
  whole_days integer not null default 0 check (whole_days >= 0),
  half_days integer not null default 0 check (half_days >= 0),
  day_credit numeric(6, 1) not null default 0 check (day_credit >= 0),
  -- Days in the range with a time in and no time out: not paid until fixed (P6).
  open_days integer not null default 0 check (open_days >= 0),
  late_days integer not null default 0 check (late_days >= 0),
  late_minutes integer not null default 0 check (late_minutes >= 0),
  overtime_minutes integer not null default 0 check (overtime_minutes >= 0),
  gross numeric(12, 2) not null default 0 check (gross >= 0),
  late_deduction numeric(12, 2) not null default 0 check (late_deduction >= 0),
  additions numeric(12, 2) not null default 0 check (additions >= 0),
  deductions numeric(12, 2) not null default 0 check (deductions >= 0),
  net numeric(12, 2) not null default 0,
  unique (run_id, user_id)
);
create index payslips_user on public.payslips (user_id);

create table public.payslip_lines (
  id uuid primary key default gen_random_uuid(),
  payslip_id uuid not null references public.payslips (id) on delete cascade,
  branch_id text not null references public.branches (id),
  kind text not null check (kind in ('addition', 'deduction')),
  category text not null check (category in
    ('bonus', 'allowance', 'holiday', 'advance', 'shortage', 'other')),
  amount numeric(12, 2) not null check (amount between 0.01 and 1000000),
  note text check (char_length(note) between 1 and 200),
  advance_id uuid references public.cash_advances (id),
  created_at timestamptz not null default now(),
  check ((category = 'advance') = (advance_id is not null)),
  check (category <> 'advance' or kind = 'deduction'),
  check (category not in ('bonus', 'allowance', 'holiday') or kind = 'addition'),
  check (category <> 'shortage' or kind = 'deduction')
);
create index payslip_lines_payslip on public.payslip_lines (payslip_id);
create index payslip_lines_advance on public.payslip_lines (advance_id) where advance_id is not null;

alter table public.payroll_runs enable row level security;
alter table public.payslips enable row level security;
alter table public.payslip_lines enable row level security;

-- The Owner of the branch reads them. Staff see their own finalized payslips from part 4.
create policy payroll_runs_select_owner on public.payroll_runs
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));
create policy payslips_select_owner on public.payslips
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));
create policy payslip_lines_select_owner on public.payslip_lines
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));

revoke all on public.payroll_runs, public.payslips, public.payslip_lines
  from public, anon, authenticated, service_role;
grant select on public.payroll_runs, public.payslips, public.payslip_lines to authenticated;

-- What is left of an advance: its amount less what finalized payslips took off it.
create function private.advance_left(p_advance uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select a.amount - coalesce((
    select sum(l.amount) from public.payslip_lines l
    join public.payslips s on s.id = l.payslip_id
    join public.payroll_runs r on r.id = s.run_id
    where l.advance_id = a.id and r.status = 'finalized'
  ), 0)
  from public.cash_advances a where a.id = p_advance;
$$;

-- Adds up a payslip's lines and works out its net.
create function private.payslip_totals(p_payslip uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.payslips s
  set additions = t.additions, deductions = t.deductions,
    net = s.gross - s.late_deduction + t.additions - t.deductions
  from (
    select coalesce(sum(l.amount) filter (where l.kind = 'addition'), 0) as additions,
      coalesce(sum(l.amount) filter (where l.kind = 'deduction'), 0) as deductions
    from public.payslip_lines l where l.payslip_id = p_payslip
  ) t
  where s.id = p_payslip;
$$;

-- (Re)works out every payslip of a draft from attendance, the rates and the advances. The
-- Owner's own lines (part 3) are kept; the advance lines are worked out again.
create function private.draft_payslips(p_run uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.payroll_runs;
  v_person record;
  v_slip uuid;
  v_adv record;
  v_take numeric(12, 2);
begin
  select * into v_run from public.payroll_runs r where r.id = p_run for update;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;

  for v_person in
    select pr.id, pr.display_name, pr.role, rt.daily_rate,
      coalesce(d.whole_days, 0) as whole_days, coalesce(d.half_days, 0) as half_days,
      coalesce(d.day_credit, 0) as day_credit, coalesce(d.open_days, 0) as open_days,
      coalesce(d.late_days, 0) as late_days, coalesce(d.late_minutes, 0) as late_minutes,
      coalesce(d.overtime_minutes, 0) as overtime_minutes,
      coalesce(d.late_flat, 0) as late_flat, coalesce(d.late_by_minutes, 0) as late_by_minutes
    from public.profiles pr
    left join public.pay_rates rt on rt.user_id = pr.id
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
        coalesce(sum(round(rt.daily_rate / nullif((a.rules ->> 'paidMinutesPerDay')::numeric, 0)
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

    delete from public.payslip_lines l where l.payslip_id = v_slip and l.category = 'advance';
    for v_adv in
      select a.id, a.per_run, a.note, a.given_on, private.advance_left(a.id) as left_amount
      from public.cash_advances a
      where a.user_id = v_person.id and a.branch_id = v_run.branch_id and a.cancelled_at is null
        and a.given_on <= v_run.period_end
      order by a.given_on, a.created_at
    loop
      v_take := least(v_adv.left_amount, coalesce(v_adv.per_run, v_adv.left_amount));
      if v_take > 0 then
        insert into public.payslip_lines (payslip_id, branch_id, kind, category, amount, note, advance_id)
        values (v_slip, v_run.branch_id, 'deduction', 'advance', v_take, v_adv.note, v_adv.id);
      end if;
    end loop;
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

-- PAY-01, PAY-02: the Owner starts a run for a date range; its payslips are drafted at once.
create function private.create_payroll_run(p_start date, p_end date, p_device_tag text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_id uuid;
begin
  if p_start is null or p_end is null or p_start > p_end or p_end - p_start > 62
    or p_end > private.manila_today() then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if exists (select 1 from public.payroll_runs r where r.branch_id = v_branch and r.status = 'draft') then
    raise exception 'draft_exists' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payroll_runs r where r.branch_id = v_branch and r.status = 'finalized'
      and r.period_start <= p_end and r.period_end >= p_start) then
    raise exception 'overlaps_finalized' using errcode = 'P0001';
  end if;
  insert into public.payroll_runs (branch_id, period_start, period_end, created_by)
  values (v_branch, p_start, p_end, (select auth.uid()))
  returning id into v_id;
  perform private.draft_payslips(v_id);
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (v_branch, 'payroll.runCreate', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', v_id::text, jsonb_build_object('start', p_start, 'end', p_end,
      'people', (select count(*) from public.payslips s where s.run_id = v_id),
      'net', (select coalesce(sum(s.net), 0) from public.payslips s where s.run_id = v_id)));
  return v_id;
end;
$$;

-- The draft again from the latest attendance, rates and advances (after a fix or a new rate).
create function private.recalculate_payroll_run(p_run uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
begin
  if not exists (select 1 from public.payroll_runs r where r.id = p_run and r.branch_id = v_branch) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform private.draft_payslips(p_run);
end;
$$;

-- The Owner throws a draft away (nothing was paid from it). Audit-logged.
create function private.delete_payroll_draft(p_run uuid, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_run public.payroll_runs;
begin
  select * into v_run from public.payroll_runs r where r.id = p_run and r.branch_id = v_branch for update;
  if v_run.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_run.status <> 'draft' then
    raise exception 'run_finalized' using errcode = 'P0001';
  end if;
  delete from public.payroll_runs r where r.id = p_run;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before)
  values (v_branch, 'payroll.runDelete', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'payroll_run', p_run::text, jsonb_build_object('start', v_run.period_start, 'end', v_run.period_end));
end;
$$;

-- Part 1's cancel, now with the payslips: an advance that a finalized payslip already took
-- something off can't be cancelled; a draft's line for it goes, and that payslip's net with it.
create or replace function private.cancel_cash_advance(p_id uuid, p_reason text, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_row public.cash_advances;
  v_slip uuid;
begin
  if char_length(v_reason) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.cash_advances a where a.id = p_id and a.branch_id = v_branch for update;
  if v_row.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_row.cancelled_at is not null then
    raise exception 'already_cancelled' using errcode = 'P0001';
  end if;
  if private.advance_left(p_id) < v_row.amount then
    raise exception 'already_deducted' using errcode = 'P0001';
  end if;
  update public.cash_advances a
  set cancelled_at = now(), cancelled_by = (select auth.uid()), cancel_reason = v_reason
  where a.id = p_id;
  for v_slip in
    delete from public.payslip_lines l where l.advance_id = p_id returning l.payslip_id
  loop
    perform private.payslip_totals(v_slip);
  end loop;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (v_branch, 'payroll.advanceCancel', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'cash_advance', p_id::text,
    jsonb_build_object('name', (select pr.display_name from public.profiles pr where pr.id = v_row.user_id),
      'amount', v_row.amount, 'givenOn', v_row.given_on, 'note', v_row.note),
    jsonb_build_object('cancelled', true), v_reason);
end;
$$;

create function public.create_payroll_run(p_start date, p_end date, p_device_tag text default null)
returns uuid
language sql
security invoker
set search_path = ''
as $$ select private.create_payroll_run(p_start, p_end, p_device_tag); $$;

create function public.recalculate_payroll_run(p_run uuid)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.recalculate_payroll_run(p_run); $$;

create function public.delete_payroll_draft(p_run uuid, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.delete_payroll_draft(p_run, p_device_tag); $$;

-- Internal: only the functions above call these.
revoke execute on function private.advance_left(uuid) from public, anon, authenticated;
revoke execute on function private.payslip_totals(uuid) from public, anon, authenticated;
revoke execute on function private.draft_payslips(uuid) from public, anon, authenticated;

revoke execute on function private.create_payroll_run(date, date, text) from public, anon;
grant execute on function private.create_payroll_run(date, date, text) to authenticated;
revoke execute on function private.recalculate_payroll_run(uuid) from public, anon;
grant execute on function private.recalculate_payroll_run(uuid) to authenticated;
revoke execute on function private.delete_payroll_draft(uuid, text) from public, anon;
grant execute on function private.delete_payroll_draft(uuid, text) to authenticated;
revoke execute on function public.create_payroll_run(date, date, text) from public, anon;
grant execute on function public.create_payroll_run(date, date, text) to authenticated;
revoke execute on function public.recalculate_payroll_run(uuid) from public, anon;
grant execute on function public.recalculate_payroll_run(uuid) to authenticated;
revoke execute on function public.delete_payroll_draft(uuid, text) from public, anon;
grant execute on function public.delete_payroll_draft(uuid, text) to authenticated;
