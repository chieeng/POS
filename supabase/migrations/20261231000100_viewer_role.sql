-- AUTH-06 (the owner's decision of Dec 30, 2026): a view-only role for the store's owner. It is
-- stored as 'viewer' and shown as "Owner"; the role stored as 'owner' keeps every right and is shown
-- as "Admin". The viewer reads three summaries (viewer_store, viewer_staff, viewer_person), signs in
-- and out, and nothing else.

alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('owner', 'special_sales', 'sales', 'viewer'));

-- Who may use the store's functions and tables. A list, not "everyone but the Owner": a role that is
-- not named here is refused.
create or replace function private.has_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active() and coalesce(
    private."current_role"() in ('sales', 'special_sales')
      or (private."current_role"() = 'owner' and private.is_aal2()),
    false
  );
$$;

create function private.is_viewer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active() and coalesce(private."current_role"() = 'viewer', false);
$$;

-- A person's own payslip also asks for access: these two were the only reads of pay that did not.
create or replace function private.own_finalized_run(p_run uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_access() and exists (select 1 from public.payroll_runs r join public.payslips s on s.run_id = r.id
    where r.id = p_run and r.status = 'finalized' and s.user_id = (select auth.uid()));
$$;

create or replace function private.own_finalized_payslip(p_payslip uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_access() and exists (select 1 from public.payslips s join public.payroll_runs r on r.id = s.run_id
    where s.id = p_payslip and r.status = 'finalized' and s.user_id = (select auth.uid()));
$$;

-- ---- Signing in ------------------------------------------------------------------------------------

create or replace function private.record_sign_in(p_device_tag text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text;
begin
  if v_uid is null or not (private.has_access() or private.is_viewer()) then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select p.branch_id into v_branch from public.profiles p where p.id = v_uid;

  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id)
  values (
    v_branch, 'auth.signIn', v_uid, private.valid_device_tag(p_device_tag), 'user', v_uid::text
  );
end;
$$;

alter policy devices_select_own on public.devices
  using (((select private.has_access()) or (select private.is_viewer())) and user_id = (select auth.uid()));
alter policy devices_insert_own on public.devices
  with check (((select private.has_access()) or (select private.is_viewer())) and user_id = (select auth.uid()));
alter policy devices_update_own on public.devices
  using (((select private.has_access()) or (select private.is_viewer())) and user_id = (select auth.uid()))
  with check (((select private.has_access()) or (select private.is_viewer())) and user_id = (select auth.uid()));

-- ---- The account --------------------------------------------------------------------------------------

-- As before, plus: nobody is changed into the viewer or out of it. It is always a new account, so it
-- never carries a staff member's own records, and never turns into one that can sell.
create or replace function public.admin_set_role(
  p_actor uuid,
  p_user_id uuid,
  p_role text,
  p_device_tag text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.owner_branch(p_actor);
  v_user public.profiles;
begin
  -- The store must never lose its only Admin by accident.
  if p_actor = p_user_id then
    raise exception 'self_forbidden' using errcode = 'P0001';
  end if;
  if p_role is null or p_role not in ('owner', 'special_sales', 'sales', 'viewer') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select * into v_user from public.profiles p
  where p.id = p_user_id and p.branch_id = v_branch
  for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if not v_user.active then
    raise exception 'account_off' using errcode = 'P0001';
  end if;
  if v_user.role = p_role then
    return;
  end if;
  if 'viewer' in (v_user.role, p_role) then
    raise exception 'role_fixed' using errcode = 'P0001';
  end if;

  update public.profiles p set role = p_role where p.id = p_user_id;
  perform private.end_sessions(p_user_id);

  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (
    v_branch, 'user.setRole', p_actor, private.valid_device_tag(p_device_tag), 'user',
    p_user_id::text,
    jsonb_build_object('role', v_user.role), jsonb_build_object('role', p_role)
  );
end;
$$;

-- ---- What the viewer reads: helpers -----------------------------------------------------------------------

-- The viewer's store, or a refusal. Every read starts with this.
create function private.viewer_branch()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_viewer() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  return private.current_branch();
end;
$$;

-- The first day of today, this week (from Monday) or this month, Manila.
create function private.viewer_from(p_range text)
returns date
language plpgsql
stable
set search_path = ''
as $$
declare
  v_today date := private.manila_today();
begin
  if p_range is null or p_range not in ('today', 'week', 'month') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return case p_range when 'today' then v_today else date_trunc(p_range, v_today::timestamp)::date end;
end;
$$;

-- Money in and money given back, each at its own time. A refund counts against the person who made
-- the sale, so the people always add up to the store. Net sales, as in Reports (REP-02).
create function private.net_sales(p_branch text, p_start timestamptz, p_end timestamptz)
returns table (user_id uuid, day date, sales integer, amount numeric)
language sql
stable
set search_path = ''
as $$
  select s.salesperson_id, (s.created_at at time zone 'Asia/Manila')::date, 1, s.total
  from public.sales s
  where s.branch_id = p_branch and s.status = 'completed' and s.created_at >= p_start and s.created_at < p_end
  union all
  select s.salesperson_id, (r.created_at at time zone 'Asia/Manila')::date, 0, -r.refund_amount
  from public.returns r join public.sales s on s.id = r.sale_id
  where r.branch_id = p_branch and r.created_at >= p_start and r.created_at < p_end;
$$;

-- Each staff member on each day, by the rules of the attendance board (ATT-14): what has no record is
-- "not in yet" today, the usual rest day, or absent, and never before their first clock-in.
create function private.staff_days(p_branch text, p_from date, p_to date, p_user uuid default null)
returns table (user_id uuid, name text, day date, state text, in_at timestamptz, out_at timestamptz, late_minutes integer)
language sql
stable
set search_path = ''
as $$
  with people as (
    select pr.id, pr.display_name, pr.rest_weekday,
      pr.active and pr.role in ('sales', 'special_sales') as staff,
      (pr.created_at at time zone 'Asia/Manila')::date as since,
      (select min(a.work_date) from public.attendance a where a.user_id = pr.id and a.kind = 'worked') as first_in
    from public.profiles pr
    where pr.branch_id = p_branch and pr.role <> 'viewer' and (p_user is null or pr.id = p_user)
  )
  select p.id, p.display_name, d.day::date,
    case
      when a.kind <> 'worked' then a.kind
      when a.out_at is not null then 'done'
      when a.id is not null then case when d.day < private.manila_today() then 'no_out' else 'in' end
      when not p.staff or d.day > private.manila_today() or d.day < p.since then 'none'
      when d.day < private.manila_today() and (p.first_in is null or d.day < p.first_in) then 'none'
      when p.rest_weekday = extract(dow from d.day) then 'rest'
      when d.day = private.manila_today() then 'not_in'
      else 'absent'
    end,
    a.in_at, a.out_at, coalesce(a.late_minutes, 0)
  from people p
  cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d (day)
  left join public.attendance a on a.user_id = p.id and a.work_date = d.day::date;
$$;

-- ---- Store ---------------------------------------------------------------------------------------------------

create function private.viewer_store(p_range text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.viewer_branch();
  v_from date := private.viewer_from(p_range);
  v_today date := private.manila_today();
  v_monday date := date_trunc('week', v_today::timestamp)::date;
  v_start timestamptz := v_from::timestamp at time zone 'Asia/Manila';
  v_end timestamptz := (v_today + 1)::timestamp at time zone 'Asia/Manila';
  v_prev timestamp;
  v_prev_end timestamptz;
  v_drawer public.drawer_sessions;
begin
  -- The same stretch one week (or month) earlier, only up to this time of day: a morning is not
  -- compared with a whole day.
  v_prev := v_from - case p_range when 'month' then interval '1 month' else interval '7 days' end;
  v_prev_end := least(v_prev + ((now() at time zone 'Asia/Manila') - v_from::timestamp), v_from::timestamp)
    at time zone 'Asia/Manila';

  select * into v_drawer from public.drawer_sessions s
  where s.branch_id = v_branch and s.business_date = v_today - 1;

  return (
    with lines as (
      select i.product_id, i.qty, i.unit_cost, i.line_total
      from public.sales s join public.sale_items i on i.sale_id = s.id
      where s.branch_id = v_branch and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
    ),
    back as (
      select (x ->> 'refund')::numeric as refund, (x ->> 'qty')::numeric as qty,
        (x ->> 'unitCost')::numeric as unit_cost, x ->> 'condition' as condition
      from public.returns r, jsonb_array_elements(r.items) x
      where r.branch_id = v_branch and r.created_at >= v_start and r.created_at < v_end
    )
    select jsonb_build_object(
      'today', v_today, 'from', v_from, 'to', v_today,
      'sales', (select coalesce(sum(n.amount), 0) from private.net_sales(v_branch, v_start, v_end) n),
      -- null while the store has nothing that old to compare with.
      'before', case when exists (
          select 1 from public.sales s
          where s.branch_id = v_branch and s.status = 'completed' and s.created_at < v_prev_end
        ) then (
          select coalesce(sum(n.amount), 0)
          from private.net_sales(v_branch, v_prev at time zone 'Asia/Manila', v_prev_end) n
        ) end,
      -- Gross profit as in Reports (REP-03): one amount, never a cost.
      'profit', (select coalesce(sum(l.line_total), 0) - coalesce(round(sum(l.qty * l.unit_cost), 2), 0) from lines l)
        - (select coalesce(sum(b.refund), 0) - coalesce(round(sum(b.qty * b.unit_cost) filter (where b.condition = 'stock'), 2), 0)
           from back b),
      'noCost', exists (select 1 from lines l where l.unit_cost is null),
      'week', (
        select jsonb_agg(jsonb_build_object('day', d.day::date, 'sales', coalesce(n.amount, 0)) order by d.day)
        from generate_series(v_monday::timestamp, (v_monday + 6)::timestamp, interval '1 day') as d (day)
        left join (
          select w.day, sum(w.amount) as amount
          from private.net_sales(v_branch, v_monday::timestamp at time zone 'Asia/Manila', v_end) w
          group by w.day
        ) n on n.day = d.day::date
      ),
      -- Yesterday only. An amount is sent once the drawer is counted, never while it is open.
      'drawer', jsonb_build_object(
        'state', case
          when v_drawer.id is null then 'none'
          when v_drawer.status <> 'closed' then v_drawer.status
          when v_drawer.over_short < 0 then 'short'
          when v_drawer.over_short > 0 then 'over'
          else 'matched'
        end,
        'amount', case when v_drawer.status = 'closed' then nullif(abs(v_drawer.over_short), 0) end
      ),
      'best', coalesce((
        select jsonb_agg(jsonb_build_object('name', b.name, 'amount', b.amount) order by b.amount desc, b.name)
        from (
          select p.name, sum(l.line_total) as amount
          from lines l join public.products p on p.id = l.product_id
          group by l.product_id, p.name
          order by 2 desc, 1
          limit 3
        ) b
      ), '[]'::jsonb)
    )
  );
end;
$$;

-- ---- Staff ---------------------------------------------------------------------------------------------------

create function private.viewer_staff(p_range text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.viewer_branch();
  v_from date := private.viewer_from(p_range);
  v_today date := private.manila_today();
begin
  return (
    with days as materialized (
      select * from private.staff_days(v_branch, v_from, v_today)
    ),
    sold as (
      select n.user_id, sum(n.sales) as count, sum(n.amount) as amount
      from private.net_sales(v_branch, v_from::timestamp at time zone 'Asia/Manila',
        (v_today + 1)::timestamp at time zone 'Asia/Manila') n
      group by n.user_id
    ),
    people as (
      select d.user_id, d.name,
        max(d.state) filter (where d.day = v_today) as state,
        max(d.in_at) filter (where d.day = v_today) as in_at,
        max(d.out_at) filter (where d.day = v_today) as out_at,
        coalesce(max(d.late_minutes) filter (where d.day = v_today), 0) as late_minutes,
        count(*) filter (where d.state in ('in', 'done', 'no_out')) as days_in,
        count(*) filter (where d.late_minutes > 0) as late,
        count(*) filter (where d.state = 'absent') as absent,
        bool_or(d.state <> 'none') as listed
      from days d
      group by d.user_id, d.name
    )
    select jsonb_build_object(
      'today', v_today, 'from', v_from, 'to', v_today,
      'here', count(*) filter (where p.state = 'in'),
      'late', coalesce(sum(p.late), 0),
      'absent', coalesce(sum(p.absent), 0),
      'people', coalesce(jsonb_agg(jsonb_build_object(
        'id', p.user_id, 'name', p.name, 'state', p.state, 'in', p.in_at, 'out', p.out_at,
        'lateMinutes', p.late_minutes, 'sales', coalesce(s.amount, 0), 'count', coalesce(s.count, 0),
        'daysIn', p.days_in, 'late', p.late, 'absent', p.absent
      ) order by coalesce(s.amount, 0) desc, p.name), '[]'::jsonb)
    )
    from people p left join sold s on s.user_id = p.user_id
    where p.listed or s.user_id is not null
  );
end;
$$;

create function private.viewer_person(p_user uuid, p_range text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.viewer_branch();
  v_from date := private.viewer_from(p_range);
  v_today date := private.manila_today();
  v_name text;
begin
  select pr.display_name into v_name from public.profiles pr
  where pr.id = p_user and pr.branch_id = v_branch and pr.role <> 'viewer';
  if v_name is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return (
    with days as (
      select d.day, d.state, d.in_at, d.out_at, d.late_minutes, n.count, n.amount
      from private.staff_days(v_branch, v_from, v_today, p_user) d
      left join (
        select x.day, sum(x.sales) as count, sum(x.amount) as amount
        from private.net_sales(v_branch, v_from::timestamp at time zone 'Asia/Manila',
          (v_today + 1)::timestamp at time zone 'Asia/Manila') x
        where x.user_id = p_user
        group by x.day
      ) n on n.day = d.day
    )
    select jsonb_build_object(
      'today', v_today, 'from', v_from, 'to', v_today, 'name', v_name,
      'sales', coalesce(sum(d.amount), 0), 'count', coalesce(sum(d.count), 0),
      'daysIn', count(*) filter (where d.state in ('in', 'done', 'no_out')),
      'late', count(*) filter (where d.late_minutes > 0),
      'absent', count(*) filter (where d.state = 'absent'),
      'days', coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day, 'state', d.state, 'in', d.in_at, 'out', d.out_at, 'lateMinutes', d.late_minutes,
        'sales', coalesce(d.amount, 0)
      ) order by d.day desc) filter (where d.state <> 'none' or d.amount is not null), '[]'::jsonb)
    )
    from days d
  );
end;
$$;

-- ---- The API ----------------------------------------------------------------------------------------------------

create function public.viewer_store(p_range text)
returns jsonb language sql stable set search_path = ''
as $$ select private.viewer_store(p_range); $$;

create function public.viewer_staff(p_range text)
returns jsonb language sql stable set search_path = ''
as $$ select private.viewer_staff(p_range); $$;

create function public.viewer_person(p_user uuid, p_range text)
returns jsonb language sql stable set search_path = ''
as $$ select private.viewer_person(p_user, p_range); $$;

revoke execute on function
  private.is_viewer(), private.viewer_branch(), private.viewer_from(text),
  private.net_sales(text, timestamptz, timestamptz), private.staff_days(text, date, date, uuid),
  private.viewer_store(text), private.viewer_staff(text), private.viewer_person(uuid, text),
  public.viewer_store(text), public.viewer_staff(text), public.viewer_person(uuid, text)
from public, anon;
grant execute on function
  private.is_viewer(),
  private.viewer_store(text), private.viewer_staff(text), private.viewer_person(uuid, text),
  public.viewer_store(text), public.viewer_staff(text), public.viewer_person(uuid, text)
to authenticated;
