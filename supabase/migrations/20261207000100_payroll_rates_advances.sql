-- Payroll, part 1 of 5 (SRS PAY-04, ATT-10; docs/PLAN-AFTER-GO-LIVE.md section 5): daily rates
-- and cash advances (vale), behind the "Payroll" switch (OFF by default). Additive only: two new
-- tables and their functions; nothing that exists changes.
--
--   pay_rates          one daily rate per staff member (Sales or Special Sales). The Owner only:
--                      staff can't read anyone's rate, their own included (ATT-10). Each change is
--                      audit-logged with the old and new rate. A pay run (part 2) copies the rate
--                      into the payslip, so a later change never alters a finished payslip.
--   cash_advances      money given ahead of payday. Deducted in the next pay run (part 2), all at
--                      once or a set amount per run (per_run). The Owner only. Cancelling needs a
--                      reason and is audit-logged; nothing is ever deleted.
--
--   set_daily_rate(user, rate)                              the Owner (2-step), switch on
--   add_cash_advance(user, amount, given_on, note, per_run) the Owner (2-step), switch on
--   cancel_cash_advance(id, reason)                         the Owner (2-step), switch on

create table public.pay_rates (
  user_id uuid primary key references public.profiles (id),
  branch_id text not null references public.branches (id),
  daily_rate numeric(12, 2) not null check (daily_rate between 0.01 and 100000),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users (id)
);

create table public.cash_advances (
  id uuid primary key default gen_random_uuid(),
  branch_id text not null references public.branches (id),
  user_id uuid not null references public.profiles (id),
  amount numeric(12, 2) not null check (amount between 0.01 and 1000000),
  -- null: the whole amount left comes off the next pay run; otherwise at most this much per run.
  per_run numeric(12, 2) check (per_run is null or (per_run > 0 and per_run <= amount)),
  given_on date not null,
  note text not null check (char_length(note) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users (id),
  cancel_reason text check (char_length(cancel_reason) between 1 and 200),
  check ((cancelled_at is null) = (cancelled_by is null) and (cancelled_at is null) = (cancel_reason is null))
);

create index cash_advances_branch_user on public.cash_advances (branch_id, user_id, given_on);

alter table public.pay_rates enable row level security;
alter table public.cash_advances enable row level security;

-- Read by the Owner of the branch only. Nobody writes from a client: only the functions below.
create policy pay_rates_select_owner on public.pay_rates
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));
create policy cash_advances_select_owner on public.cash_advances
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));

revoke all on public.pay_rates, public.cash_advances from public, anon, authenticated, service_role;
grant select on public.pay_rates, public.cash_advances to authenticated;

-- The Owner (2-step) with the Payroll switch on; returns the branch.
create function private.payroll_owner_branch()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.current_branch();
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if not private.feature_on(v_branch, 'payroll') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
  return v_branch;
end;
$$;

-- A staff member of the branch who can be paid: Sales or Special Sales, active or not.
create function private.payroll_staff_name(p_branch text, p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  select pr.display_name into v_name from public.profiles pr
  where pr.id = p_user and pr.branch_id = p_branch and pr.role in ('sales', 'special_sales');
  if v_name is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_name;
end;
$$;

create function private.set_daily_rate(p_user uuid, p_rate numeric, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_name text;
  v_old numeric(12, 2);
begin
  if p_rate is null or p_rate < 0.01 or p_rate > 100000 or p_rate <> round(p_rate, 2) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_name := private.payroll_staff_name(v_branch, p_user);
  select r.daily_rate into v_old from public.pay_rates r where r.user_id = p_user for update;
  if v_old = p_rate then
    return;
  end if;
  insert into public.pay_rates (user_id, branch_id, daily_rate, updated_at, updated_by)
  values (p_user, v_branch, p_rate, now(), (select auth.uid()))
  on conflict (user_id) do update
    set daily_rate = excluded.daily_rate, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (v_branch, 'payroll.rate', (select auth.uid()), private.valid_device_tag(p_device_tag), 'user', p_user::text,
    jsonb_build_object('name', v_name, 'dailyRate', v_old),
    jsonb_build_object('name', v_name, 'dailyRate', p_rate));
end;
$$;

create function private.add_cash_advance(p_user uuid, p_amount numeric, p_given_on date, p_note text,
  p_per_run numeric default null, p_device_tag text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_name text;
  v_note text := btrim(coalesce(p_note, ''));
  v_id uuid;
begin
  if p_amount is null or p_amount < 0.01 or p_amount > 1000000 or p_amount <> round(p_amount, 2)
    or (p_per_run is not null and (p_per_run <= 0 or p_per_run > p_amount or p_per_run <> round(p_per_run, 2)))
    or p_given_on is null or p_given_on > private.manila_today() or p_given_on < private.manila_today() - 366
    or char_length(v_note) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_name := private.payroll_staff_name(v_branch, p_user);
  insert into public.cash_advances (branch_id, user_id, amount, per_run, given_on, note, created_by)
  values (v_branch, p_user, p_amount, p_per_run, p_given_on, v_note, (select auth.uid()))
  returning id into v_id;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (v_branch, 'payroll.advance', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'cash_advance', v_id::text,
    jsonb_build_object('name', v_name, 'amount', p_amount, 'perRun', p_per_run, 'givenOn', p_given_on,
      'note', v_note));
  return v_id;
end;
$$;

-- Part 2 refuses this once any of the advance has come off a payslip.
create function private.cancel_cash_advance(p_id uuid, p_reason text, p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.payroll_owner_branch();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_row public.cash_advances;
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
  update public.cash_advances a
  set cancelled_at = now(), cancelled_by = (select auth.uid()), cancel_reason = v_reason
  where a.id = p_id;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (v_branch, 'payroll.advanceCancel', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'cash_advance', p_id::text,
    jsonb_build_object('name', (select pr.display_name from public.profiles pr where pr.id = v_row.user_id),
      'amount', v_row.amount, 'givenOn', v_row.given_on, 'note', v_row.note),
    jsonb_build_object('cancelled', true), v_reason);
end;
$$;

create function public.set_daily_rate(p_user uuid, p_rate numeric, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.set_daily_rate(p_user, p_rate, p_device_tag); $$;

create function public.add_cash_advance(p_user uuid, p_amount numeric, p_given_on date, p_note text,
  p_per_run numeric default null, p_device_tag text default null)
returns uuid
language sql
security invoker
set search_path = ''
as $$ select private.add_cash_advance(p_user, p_amount, p_given_on, p_note, p_per_run, p_device_tag); $$;

create function public.cancel_cash_advance(p_id uuid, p_reason text, p_device_tag text default null)
returns void
language sql
security invoker
set search_path = ''
as $$ select private.cancel_cash_advance(p_id, p_reason, p_device_tag); $$;

revoke execute on function private.payroll_owner_branch() from public, anon;
grant execute on function private.payroll_owner_branch() to authenticated;
revoke execute on function private.payroll_staff_name(text, uuid) from public, anon;
grant execute on function private.payroll_staff_name(text, uuid) to authenticated;
revoke execute on function private.set_daily_rate(uuid, numeric, text) from public, anon;
grant execute on function private.set_daily_rate(uuid, numeric, text) to authenticated;
revoke execute on function private.add_cash_advance(uuid, numeric, date, text, numeric, text) from public, anon;
grant execute on function private.add_cash_advance(uuid, numeric, date, text, numeric, text) to authenticated;
revoke execute on function private.cancel_cash_advance(uuid, text, text) from public, anon;
grant execute on function private.cancel_cash_advance(uuid, text, text) to authenticated;
revoke execute on function public.set_daily_rate(uuid, numeric, text) from public, anon;
grant execute on function public.set_daily_rate(uuid, numeric, text) to authenticated;
revoke execute on function public.add_cash_advance(uuid, numeric, date, text, numeric, text) from public, anon;
grant execute on function public.add_cash_advance(uuid, numeric, date, text, numeric, text) to authenticated;
revoke execute on function public.cancel_cash_advance(uuid, text, text) from public, anon;
grant execute on function public.cancel_cash_advance(uuid, text, text) to authenticated;
