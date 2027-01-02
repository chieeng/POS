-- AUTH-06, part C (the owner's decision of Dec 30, 2026): what the view-only Owner's screens need on
-- top of the first three reads: the last 7 days, today's sales as they happen, and the stock. The
-- viewer is also not staff for the server: no attendance, no rest day, no own clock-in time.

-- ---- One place for sales, one for stock ----------------------------------------------------------------------

-- As before, plus the moment and the id of each line, so today's list and every total come from here.
drop function private.net_sales(text, timestamptz, timestamptz);
create function private.net_sales(p_branch text, p_start timestamptz, p_end timestamptz)
returns table (user_id uuid, day date, sales integer, amount numeric, at timestamptz, ref uuid)
language sql
stable
set search_path = ''
as $$
  select s.salesperson_id, (s.created_at at time zone 'Asia/Manila')::date, 1, s.total, s.created_at, s.id
  from public.sales s
  where s.branch_id = p_branch and s.status = 'completed' and s.created_at >= p_start and s.created_at < p_end
  union all
  select s.salesperson_id, (r.created_at at time zone 'Asia/Manila')::date, 0, -r.refund_amount, r.created_at, r.id
  from public.returns r join public.sales s on s.id = r.sale_id
  where r.branch_id = p_branch and r.created_at >= p_start and r.created_at < p_end;
$$;

-- INV-05, the rule of the low-stock list: active products, out at 0 or below, low at or below
-- "Low stock at" when one is set.
create function private.stock_states(p_branch text)
returns table (name text, unit text, qty numeric, state text, spare numeric)
language sql
stable
set search_path = ''
as $$
  select p.name, p.unit, p.stock_qty,
    case when p.stock_qty <= 0 then 'out'
      when p.reorder_level > 0 and p.stock_qty <= p.reorder_level then 'low'
      else 'enough' end,
    p.stock_qty - p.reorder_level
  from public.products p
  where p.branch_id = p_branch and p.active;
$$;

-- ---- Store: the last 7 days, and how many products are low or out -----------------------------------------------

create or replace function private.viewer_store(p_range text)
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
      -- The 7 days that end today, as in Reports.
      'days', (
        select jsonb_agg(jsonb_build_object('day', d.day::date, 'sales', coalesce(n.amount, 0)) order by d.day)
        from generate_series((v_today - 6)::timestamp, v_today::timestamp, interval '1 day') as d (day)
        left join (
          select w.day, sum(w.amount) as amount
          from private.net_sales(v_branch, (v_today - 6)::timestamp at time zone 'Asia/Manila', v_end) w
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
      'lowOrOut', (select count(*) from private.stock_states(v_branch) t where t.state <> 'enough'),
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

-- ---- Sales today, as they happen ---------------------------------------------------------------------------------

-- The screen asks every 10 seconds. It sends back the stamp of what it shows: nothing new, and the
-- answer is that stamp alone. No live table feed is opened to the viewer.
create function private.viewer_sales(p_limit integer, p_stamp text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.viewer_branch();
  v_today date := private.manila_today();
  v_answer jsonb;
  v_stamp text;
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  with today as (
    select n.at, n.ref, n.sales, n.amount, pr.display_name as name
    from private.net_sales(v_branch, v_today::timestamp at time zone 'Asia/Manila',
      (v_today + 1)::timestamp at time zone 'Asia/Manila') n
    join public.profiles pr on pr.id = n.user_id
  ),
  newest as (
    select * from today order by at desc, ref limit p_limit
  )
  select jsonb_build_object(
      'today', v_today,
      'count', (select coalesce(sum(t.sales), 0) from today t),
      'more', (select count(*) from today) > p_limit,
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object('at', l.at, 'name', l.name, 'amount', l.amount) order by l.at desc, l.ref)
        from newest l
      ), '[]'::jsonb)
    )
  into v_answer;
  v_stamp := md5(v_answer::text);
  if v_stamp = p_stamp then
    return jsonb_build_object('stamp', v_stamp);
  end if;
  return v_answer || jsonb_build_object('stamp', v_stamp);
end;
$$;

-- ---- Stock ---------------------------------------------------------------------------------------------------------

create function private.viewer_stock()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.viewer_branch();
begin
  return (
    select jsonb_build_object(
      'enough', count(*) filter (where t.state = 'enough'),
      'low', count(*) filter (where t.state = 'low'),
      'out', count(*) filter (where t.state = 'out'),
      -- Out first, then the lowest against "Low stock at", as on the Admin's home.
      'lowOrOut', coalesce(jsonb_agg(
        jsonb_build_object('name', t.name, 'unit', t.unit, 'qty', t.qty, 'state', t.state)
        order by t.state = 'low', t.spare, t.name
      ) filter (where t.state <> 'enough'), '[]'::jsonb),
      'rest', coalesce(jsonb_agg(
        jsonb_build_object('name', t.name, 'unit', t.unit, 'qty', t.qty) order by t.name
      ) filter (where t.state = 'enough'), '[]'::jsonb)
    )
    from private.stock_states(v_branch) t
  );
end;
$$;

create function public.viewer_sales(p_limit integer default 50, p_stamp text default null)
returns jsonb language sql stable set search_path = ''
as $$ select private.viewer_sales(p_limit, p_stamp); $$;

create function public.viewer_stock()
returns jsonb language sql stable set search_path = ''
as $$ select private.viewer_stock(); $$;

revoke execute on function
  private.net_sales(text, timestamptz, timestamptz), private.stock_states(text),
  private.viewer_sales(integer, text), private.viewer_stock(),
  public.viewer_sales(integer, text), public.viewer_stock()
from public, anon;
grant execute on function
  private.viewer_sales(integer, text), private.viewer_stock(),
  public.viewer_sales(integer, text), public.viewer_stock()
to authenticated;

-- ---- Not staff ----------------------------------------------------------------------------------------------------------

-- The four functions below change in one place each: the viewer is not a person with days.

create or replace function private.apply_attendance_fix(p_user uuid, p_day date, p_in time without time zone, p_out time without time zone, p_reason text, p_device_tag text, p_request_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_reason text := private.catalog_text(p_reason, 200, true);
  v_row public.attendance;
  v_before jsonb;
  v_rules jsonb;
  v_in timestamptz;
  v_out timestamptz;
  v_result jsonb;
begin
  if p_day is null or p_day > private.manila_today() or (p_in is null and p_out is null) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if private.is_future(p_day, p_in) or private.is_future(p_day, p_out) then
    raise exception 'future_time' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles pr where pr.id = p_user and pr.branch_id = v_branch and pr.role <> 'viewer') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_row from public.attendance a where a.user_id = p_user and a.work_date = p_day for update;
  v_before := case when found then jsonb_build_object('kind', v_row.kind, 'in', v_row.in_at, 'out', v_row.out_at) end;
  v_rules := case when found and v_row.rules <> '{}' then v_row.rules
    else private.attendance_rules(v_branch, p_user) end;
  v_in := coalesce(private.at_on(p_day, p_in), case when v_row.kind = 'worked' then v_row.in_at end);
  v_out := coalesce(private.at_on(p_day, p_out), case when v_row.kind = 'worked' then v_row.out_at end);
  if v_in is null then
    -- A time out alone needs a time in to go with it.
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_out is not null and v_out <= v_in then
    raise exception 'out_before_in' using errcode = '22023';
  end if;
  v_result := private.attendance_day(v_rules, private.minutes_on(v_in, p_day),
    case when v_out is null then null else private.minutes_on(v_out, p_day) end);

  if v_row.id is null then
    insert into public.attendance
      (branch_id, user_id, user_name, work_date, kind, in_at, out_at, start_type, late_minutes,
       day_type, day_credit, early_minutes, overtime_minutes, flags, rules, note)
    values (
      v_branch, p_user, (select pr.display_name from public.profiles pr where pr.id = p_user), p_day,
      'worked', v_in, v_out, v_result ->> 'startType', (v_result ->> 'lateMinutes')::integer,
      v_result ->> 'dayType', (v_result ->> 'dayCredit')::numeric,
      (v_result ->> 'earlyMinutes')::integer, (v_result ->> 'overtimeMinutes')::integer,
      array['edited'], v_rules, v_reason
    )
    returning * into v_row;
  else
    update public.attendance a set
      kind = 'worked', in_at = v_in, out_at = v_out, start_type = v_result ->> 'startType',
      late_minutes = (v_result ->> 'lateMinutes')::integer, day_type = v_result ->> 'dayType',
      day_credit = (v_result ->> 'dayCredit')::numeric,
      early_minutes = (v_result ->> 'earlyMinutes')::integer,
      overtime_minutes = (v_result ->> 'overtimeMinutes')::integer,
      flags = case when 'edited' = any (a.flags) then a.flags else a.flags || 'edited'::text end,
      rules = v_rules, note = v_reason, updated_at = now()
    where a.id = v_row.id
    returning * into v_row;
  end if;

  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, before, after, reason)
  values (
    v_branch, 'attendance.fix', v_uid, private.valid_device_tag(p_device_tag), 'attendance',
    v_row.id::text, v_before,
    jsonb_build_object('name', v_row.user_name, 'day', p_day, 'in', v_row.in_at, 'out', v_row.out_at,
      'dayType', v_row.day_type, 'lateMinutes', v_row.late_minutes, 'requestId', p_request_id),
    v_reason
  );
  return to_jsonb(v_row);
end;
$$;

create or replace function private.mark_attendance_day(p_user uuid, p_day date, p_kind text, p_reason text, p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_reason text := private.catalog_text(p_reason, 200, true);
  v_row public.attendance;
  v_name text;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_day is null or p_kind is null or p_kind not in ('absent', 'rest', 'clear') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select pr.display_name into v_name from public.profiles pr where pr.id = p_user and pr.branch_id = v_branch and pr.role <> 'viewer';
  if v_name is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_row from public.attendance a where a.user_id = p_user and a.work_date = p_day for update;
  if found and v_row.kind = 'worked' then
    raise exception 'has_times' using errcode = '22023';
  end if;
  if p_kind = 'clear' then
    delete from public.attendance a where a.id = v_row.id;
  elsif found then
    update public.attendance a set kind = p_kind, note = v_reason, updated_at = now() where a.id = v_row.id;
  else
    insert into public.attendance (branch_id, user_id, user_name, work_date, kind, note)
    values (v_branch, p_user, v_name, p_day, p_kind, v_reason);
  end if;
  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  values (
    v_branch, 'attendance.mark', v_uid, private.valid_device_tag(p_device_tag), 'attendance',
    private.day_key(p_user, p_day)::text,
    jsonb_build_object('name', v_name, 'day', p_day, 'kind', p_kind), v_reason
  );
end;
$$;

create or replace function private.set_own_clock_in(p_user uuid, p_time text, p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_person public.profiles;
  v_time time;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if not private.feature_on(v_branch, 'ownClockIn') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
  select * into v_person from public.profiles p where p.id = p_user and p.branch_id = v_branch;
  if v_person.id is null then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if v_person.role in ('owner', 'viewer') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_time is not null then
    if p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_time := p_time::time;
    -- A morning time: before the afternoon line, like the store's own (branches_attendance_lines).
    if v_time >= (select b.afternoon_line from public.branches b where b.id = v_branch) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  end if;
  if v_person.clock_in_override is not distinct from v_time then
    return;
  end if;

  update public.profiles p set clock_in_override = v_time where p.id = p_user;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (v_branch, 'user.setOwnClockIn', v_uid, private.valid_device_tag(p_device_tag), 'user', p_user::text,
    jsonb_build_object('clockIn', to_char(v_person.clock_in_override, 'HH24:MI')),
    jsonb_build_object('clockIn', to_char(v_time, 'HH24:MI')));
end;
$$;

create or replace function private.set_rest_weekday(p_user uuid, p_weekday smallint, p_device_tag text DEFAULT NULL::text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old smallint;
  v_name text;
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_weekday is not null and p_weekday not between 0 and 6 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select pr.rest_weekday, pr.display_name into v_old, v_name from public.profiles pr
  where pr.id = p_user and pr.branch_id = private.current_branch() and pr.role <> 'viewer' for update;
  if v_name is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.profiles pr set rest_weekday = p_weekday where pr.id = p_user;
  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (
    private.current_branch(), 'attendance.restDay', (select auth.uid()),
    private.valid_device_tag(p_device_tag), 'user', p_user::text,
    jsonb_build_object('name', v_name, 'weekday', v_old),
    jsonb_build_object('name', v_name, 'weekday', p_weekday)
  );
end;
$$;
