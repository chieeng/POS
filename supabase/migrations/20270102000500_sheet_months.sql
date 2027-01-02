-- SYS-05 (the owner's decision of Jan 2, 2027): in the long lists each month folds open and closed
-- under one line with its name and totals.
--
-- A line's number says where it stands. In a long list it is the month times a million, plus its
-- place in that month: 11000003 is the third line of November, and 11000000 is November's own
-- line. So a late line is added to the end of its month and no other line gets another number.
-- The server function works out the row in Google from these numbers.

-- The long lists. Profit is one line a day, like By day, and By month has the months.
create function private.sheet_by_month(p_tab smallint) returns boolean
language sql immutable set search_path = ''
as $$ select p_tab in (5, 6, 9, 14, 15, 17, 18, 20) $$;

-- Files made before this have lines without a month. The server function finds them in the old form
-- and writes nothing there, until two new files are connected.
delete from private.sheet_rows;
alter table private.sheet_health drop constraint sheet_health_problem_check;
alter table private.sheet_health add constraint sheet_health_problem_check check (problem in ('no_key', 'key_refused',
  'api_off', 'no_access', 'not_found', 'not_empty', 'tab_missing', 'tab_renamed', 'lines_moved', 'old_form', 'google_down', 'refused', 'app_error'));

-- As before, with the number a new row gets: the next one of its month in a long list (which is
-- refreshed by day, so all rows of one call are of one month), the next one of the tab elsewhere.
create or replace function private.sheet_put(p_file private.sheet_files, p_tab smallint, p_from date, p_to date, p_today date)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_blank jsonb := (select jsonb_agg(''::text) from private.sheet_layout() l, jsonb_array_elements(l.columns) where l.tab = p_tab);
  -- The line above the first one: the month's own, or the headings.
  v_top integer := case when private.sheet_by_month(p_tab) then extract(month from p_from)::integer * 1000000 else 1 end;
begin
  with source as materialized (
    select s.day, md5(s.row_key)::uuid as row_key, s.place, s.cells, md5(s.cells::text)::uuid as hash
    from private.sheet_source(p_file.branch_id, p_tab, p_from, p_to, p_today) s
  ),
  known as materialized (
    select r.day, r.row_key, r.hash from private.sheet_rows r
    where r.file_id = p_file.id and r.tab = p_tab and r.day between p_from and p_to and r.row_no <> v_top
  ),
  changed as (
    update private.sheet_rows r set hash = n.hash, cells = n.cells
    from (
      select k.day, k.row_key, coalesce(s.hash, md5(v_blank::text)::uuid) as hash, coalesce(s.cells, v_blank) as cells, k.hash as old
      from known k left join source s using (day, row_key)
    ) n
    where r.file_id = p_file.id and r.tab = p_tab and r.day = n.day and r.row_key = n.row_key and n.hash <> n.old
  )
  insert into private.sheet_rows (file_id, tab, row_no, day, row_key, hash, cells)
  select p_file.id, p_tab,
    (select coalesce(max(r.row_no), v_top) from private.sheet_rows r
      where r.file_id = p_file.id and r.tab = p_tab and r.row_no between v_top and v_top + 999999)
      + row_number() over (order by s.day, s.place, s.row_key),
    s.day, s.row_key, s.hash, s.cells
  from source s
  where not exists (select 1 from known k where k.day = s.day and k.row_key = s.row_key);
end;
$$;

-- The month's own line in a long list, once the month has lines: its name, and the totals that are
-- true. No Qty (bottles and kilos), no Sales under By payment (a sale paid in two ways counts
-- twice), no Refunded (it stands with the sale, and Reports counts it on the day it was given
-- back), and nothing at all about the drawer's money.
create function private.sheet_month(p_file private.sheet_files, p_tab smallint, p_month date)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_row integer := extract(month from p_month)::integer * 1000000;
  v_to date := (p_month + interval '1 month - 1 day')::date;
  v_cells jsonb := (select jsonb_agg(''::text) from private.sheet_layout() l, jsonb_array_elements(l.columns) where l.tab = p_tab);
  v_amount numeric;
  v_more numeric;
begin
  if not exists (select 1 from private.sheet_rows r
    where r.file_id = p_file.id and r.tab = p_tab and r.row_no between v_row + 1 and v_row + 999999) then
    return;
  end if;
  v_cells := jsonb_set(v_cells, '{0}', to_jsonb(to_char(p_month, 'FMMonth YYYY')));
  case p_tab
  when 6, 14 then
    select coalesce(sum(t.amount), 0), coalesce(sum(t.sales), 0) into v_amount, v_more from private.sheet_totals(p_file.branch_id, p_month, v_to) t;
    v_cells := case p_tab when 6 then jsonb_set(v_cells, '{5}', to_jsonb(v_amount))
      else jsonb_set(jsonb_set(v_cells, '{2}', to_jsonb(v_more)), '{3}', to_jsonb(v_amount)) end;
  when 15 then
    select coalesce(sum(p.amount), 0) into v_amount
    from public.sales s join public.sale_payments p on p.sale_id = s.id
    where s.branch_id = p_file.branch_id and s.status = 'completed'
      and s.created_at >= p_month::timestamp at time zone 'Asia/Manila' and s.created_at < (v_to + 1)::timestamp at time zone 'Asia/Manila';
    v_cells := jsonb_set(v_cells, '{3}', to_jsonb(v_amount));
  when 5, 17 then
    -- The sum of the lines under it: each rounded as it is shown.
    select coalesce(sum(g.amount), 0), case when bool_and(g.cost is not null) then sum(g.cost) end into v_amount, v_more
    from (
      select sum(i.line_total) as amount, case when bool_and(i.unit_cost is not null) then round(sum(i.qty * i.unit_cost), 2) end as cost
      from public.sales s join public.sale_items i on i.sale_id = s.id
      where s.branch_id = p_file.branch_id and s.status = 'completed'
        and s.created_at >= p_month::timestamp at time zone 'Asia/Manila' and s.created_at < (v_to + 1)::timestamp at time zone 'Asia/Manila'
      group by (s.created_at at time zone 'Asia/Manila')::date, i.product_id
    ) g;
    v_cells := jsonb_set(v_cells, '{4}', to_jsonb(v_amount));
    if p_tab = 17 and v_more is not null then
      v_cells := jsonb_set(v_cells, '{5}', to_jsonb(v_more));
    end if;
  else
    null;
  end case;
  insert into private.sheet_rows as r (file_id, tab, row_no, day, row_key, hash, cells)
  values (p_file.id, p_tab, v_row, p_month, md5('month')::uuid, md5(v_cells::text)::uuid, v_cells)
  on conflict (file_id, tab, row_no) do update set hash = excluded.hash, cells = excluded.cells where r.hash <> excluded.hash;
end;
$$;

-- As before, and then the months' own lines.
create or replace function private.sheet_refresh(p_today date default private.manila_today())
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_file private.sheet_files;
  v_first date;
  v_last date;
  v_since timestamptz;
  v_check_to date;
  v_days date[];
  v_now timestamptz := now();
  v record;
begin
  -- One at a time: a slow one is not joined by the next.
  if not pg_try_advisory_xact_lock(hashtext('sheet_refresh')) then
    return;
  end if;

  -- Last year's file follows late voids and returns until March; then its list is not needed.
  delete from private.sheet_rows r using private.sheet_files f
  where f.id = r.file_id and (f.year < extract(year from p_today) - 1
    or (f.year = extract(year from p_today) - 1 and extract(month from p_today) > 3));

  for v_file in
    select * from private.sheet_files f
    where f.year = extract(year from p_today)
      or (f.year = extract(year from p_today) - 1 and extract(month from p_today) <= 3)
    order by f.id for update
  loop
    v_first := make_date(v_file.year, 1, 1);
    v_last := least(p_today, make_date(v_file.year, 12, 31));
    -- Ten minutes back: a change may have been saved while the last look was under way.
    v_since := v_file.seen_at - interval '10 minutes';
    v_days := '{}';

    if v_file.checked_on is not null then
      select coalesce(array_agg(distinct x.day), '{}') into v_days from (
        select p_today as day union all select p_today - 1
        union all
        select (s.created_at at time zone 'Asia/Manila')::date from public.sales s
        where s.branch_id = v_file.branch_id and s.created_at > v_now - interval '60 days'
          and (s.synced_at >= v_since or s.voided_at >= v_since)
        union all
        select unnest(array[(s.created_at at time zone 'Asia/Manila')::date, (r.created_at at time zone 'Asia/Manila')::date])
        from public.returns r join public.sales s on s.id = r.sale_id
        where r.branch_id = v_file.branch_id and r.created_at >= v_since
        union all
        select (s.created_at at time zone 'Asia/Manila')::date
        from public.sale_corrections c join public.sales s on s.id in (c.sale_id, c.new_sale_id)
        where c.branch_id = v_file.branch_id and c.created_at >= v_since
        union all
        -- Only the latest drawer can be counted late or reopened.
        (select d.business_date from public.drawer_sessions d where d.branch_id = v_file.branch_id order by d.business_date desc limit 2)
        union all
        select a.work_date from public.attendance a where a.branch_id = v_file.branch_id and a.updated_at >= v_since
      ) x where x.day between v_first and v_last;
    end if;

    -- The daily check, not while Google is behind: what waits must not pile up.
    if v_file.checked_on is distinct from p_today
      and (select count(*) from (select 1 from private.sheet_rows r where r.file_id = v_file.id and r.cells is not null limit 5000) w) < 5000
    then
      v_check_to := least(v_file.check_from + 13, v_last);
      v_days := v_days || array(select d::date from generate_series(v_file.check_from::timestamp, v_check_to::timestamp, interval '1 day') d);
      if v_check_to >= v_last then
        v_file.check_from := v_first;
        v_file.checked_on := p_today;
      else
        v_file.check_from := v_check_to + 1;
      end if;
    end if;

    -- Each stretch of days, weeks or months once, oldest first: new lines follow the calendar.
    for v in
      select l.tab, x.start as a, case l.span when 'week' then x.start + 6 when 'month' then (x.start + interval '1 month - 1 day')::date else x.start end as z
      from private.sheet_layout() l
      cross join lateral (
        select distinct case l.span when 'day' then d.day else date_trunc(l.span, d.day)::date end as start from unnest(v_days) as d (day)
      ) x
      where l.span in ('day', 'week', 'month')
      order by l.tab, x.start
    loop
      perform private.sheet_put(v_file, v.tab, v.a, v.z, v_last);
    end loop;
    for v in
      select l.tab, x.start from private.sheet_layout() l
      cross join lateral (select distinct date_trunc('month', d.day)::date as start from unnest(v_days) as d (day)) x
      where private.sheet_by_month(l.tab)
      order by l.tab, x.start
    loop
      perform private.sheet_month(v_file, v.tab, v.start);
    end loop;

    for v in
      select l.tab from private.sheet_layout() l
      where l.span = 'whole' or (l.span = 'now' and v_file.year = extract(year from p_today))
      order by l.tab
    loop
      perform private.sheet_put(v_file, v.tab, v_first, make_date(v_file.year, 12, 31), v_last);
    end loop;

    update private.sheet_files f set check_from = v_file.check_from, checked_on = v_file.checked_on,
      seen_at = case when f.checked_on is null then f.seen_at else v_now end
    where f.id = v_file.id;
  end loop;
end;
$$;

-- Takes the ticket (once) and answers what there is to do; null for a wrong, used or old ticket.
create or replace function private.sheet_claim(p_ticket text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := private.manila_today();
begin
  update private.sheet_timer t set ticket = null, ticket_until = null
  where t.ticket = extensions.digest(coalesce(p_ticket, ''), 'sha256') and t.ticket_until > now();
  if not found then
    return null;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'file', f.id, 'kind', h.kind, 'ready', h.ready,
      'spreadsheet', case h.kind when 'store' then f.store_id else f.private_id end,
      -- The month that stays open; 13 in last year's file, where every month is over.
      'month', case when f.year = extract(year from v_today) then extract(month from v_today)::integer else 13 end,
      -- `lines` is the last line that reached Google, of each month in a long list.
      'tabs', (select jsonb_agg(jsonb_build_object('tab', l.tab, 'name', l.name, 'columns', l.columns, 'months', private.sheet_by_month(l.tab),
          'lines', (select coalesce(jsonb_agg(x.top order by x.top), '[]') from generate_series(0, 12) as m (month)
            cross join lateral (select max(r.row_no) as top from private.sheet_rows r where r.file_id = f.id and r.tab = l.tab and r.written
              and r.row_no between m.month * 1000000 and m.month * 1000000 + 999999) x
            where x.top is not null and (m.month = 0 or private.sheet_by_month(l.tab)))) order by l.place)
        from private.sheet_layout() with ordinality as l (tab, kind, name, span, columns, place) where l.kind = h.kind)
    ) order by f.year desc, h.kind desc), '[]'::jsonb)
    from private.sheet_files f join private.sheet_health h on h.file_id = f.id
    where f.year = extract(year from v_today) or (f.year = extract(year from v_today) - 1 and extract(month from v_today) <= 3)
  );
end;
$$;

-- What waits for one Google file, by tab and line. The file itself says which lines it has.
create or replace function private.sheet_batch(p_file integer, p_kind text, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('tab', b.tab, 'row', b.row_no, 'hash', b.hash, 'cells', b.cells) order by b.tab, b.row_no), '[]'::jsonb)
  from (
    select r.tab, r.row_no, r.hash, r.cells
    from private.sheet_rows r
    where r.file_id = p_file and r.cells is not null
      and r.tab in (select l.tab from private.sheet_layout() l where l.kind = p_kind)
    order by r.tab, r.row_no limit least(greatest(p_limit, 1), 5000)
  ) b;
$$;

revoke execute on function private.sheet_by_month(smallint), private.sheet_month(private.sheet_files, smallint, date)
  from public, anon, authenticated, service_role;
