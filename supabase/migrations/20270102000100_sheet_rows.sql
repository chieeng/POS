-- SYS-05, part B1 (the owner's decision of Jan 1, 2027): a readable copy of the store's records in
-- Google Sheets, one way, filled by the app. This part only works out the rows of every tab and
-- keeps what is not sent yet. Nothing here calls Google, and nothing here runs inside a sale:
-- there is no trigger, a timer (B2) calls sheet_refresh().
--
-- Each row owns one line of its tab for good, so sending it again writes the same line and can
-- never add it twice. A row waits in `cells` until the server function says Google took it.

-- ---- Everyone's days, both stores -----------------------------------------------------------------------

-- As staff_days() was, with the store. staff_days() stays the main store only (AUTH-06).
create function private.people_days(p_branch text, p_from date, p_to date, p_user uuid default null)
returns table (user_id uuid, name text, place_id uuid, day date, state text, in_at timestamptz, out_at timestamptz, late_minutes integer)
language sql
stable
set search_path = ''
as $$
  with people as (
    select pr.id, pr.display_name, pr.place_id, pr.rest_weekday,
      pr.active and pr.role in ('sales', 'special_sales', 'attendance') as staff,
      (pr.created_at at time zone 'Asia/Manila')::date as since,
      (select min(a.work_date) from public.attendance a where a.user_id = pr.id and a.kind = 'worked') as first_in
    from public.profiles pr
    where pr.branch_id = p_branch and pr.role <> 'viewer' and (p_user is null or pr.id = p_user)
  )
  select p.id, p.display_name, p.place_id, d.day::date,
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

create or replace function private.staff_days(p_branch text, p_from date, p_to date, p_user uuid default null)
returns table (user_id uuid, name text, day date, state text, in_at timestamptz, out_at timestamptz, late_minutes integer)
language sql
stable
set search_path = ''
as $$
  select d.user_id, d.name, d.day, d.state, d.in_at, d.out_at, d.late_minutes
  from private.people_days(p_branch, p_from, p_to, p_user) d where d.place_id is null;
$$;

-- ---- What is kept ------------------------------------------------------------------------------------------

-- The two Google files of one year. Made and shared by the Admin each January; the private one
-- (utang, payroll, costs) is never shared with the view-only Owner.
create table private.sheet_files (
  id smallint generated always as identity primary key,
  branch_id text not null references public.branches (id),
  year integer not null check (year between 2026 and 2100),
  store_id text not null check (store_id ~ '^[A-Za-z0-9_-]{20,100}$'),
  private_id text not null check (private_id ~ '^[A-Za-z0-9_-]{20,100}$' and private_id <> store_id),
  -- Google last took rows.
  good_at timestamptz,
  -- Changes up to here were looked for. Stays at the time of connecting until the first fill is
  -- done, so what changed during the fill is found right after it.
  seen_at timestamptz not null default now(),
  -- The daily check of the whole year, which is also the first fill: the next day to look at, and
  -- the day it was last finished (null: the first fill is still going, in the order of the days).
  check_from date not null,
  checked_on date,
  unique (branch_id, year)
);

-- One line of one tab. `hash` is of the newest content, `cells` is that content while it waits.
create table private.sheet_rows (
  file_id smallint not null references private.sheet_files (id) on delete cascade,
  tab smallint not null,
  row_no integer not null check (row_no >= 2),
  -- The day, week or month the row is about: what a refresh of those days may change.
  day date not null,
  row_key uuid not null,
  hash uuid not null,
  cells jsonb,
  primary key (file_id, tab, day, row_key),
  unique (file_id, tab, row_no)
);
create index sheet_rows_waiting on private.sheet_rows (file_id, tab, row_no) where cells is not null;

revoke all on private.sheet_files, private.sheet_rows from public, anon, authenticated, service_role;
alter table private.sheet_files enable row level security;
alter table private.sheet_rows enable row level security;

-- ---- The tabs ------------------------------------------------------------------------------------------------

-- `span` is how a tab is refreshed: by day, week or month, or as a whole. A 'now' tab is a list of
-- how things are now, and only this year's file has it. Dates are sent as Google's day numbers.
create function private.sheet_layout()
returns table (tab smallint, kind text, name text, span text, columns jsonb)
language sql
immutable
set search_path = ''
as $$
  select * from (values
    (1::smallint, 'store', 'Summary', 'whole', '[["Total","text"],["Today","any"],["This month","any"]]'::jsonb),
    (2::smallint, 'store', 'By day', 'day', '[["Date","date"],["Sales","number"],["Amount","money"],["Refunds","money"],["Net","money"]]'),
    (3::smallint, 'store', 'By week', 'week', '[["Week from","date"],["Sales","number"],["Amount","money"],["Refunds","money"],["Net","money"]]'),
    (4::smallint, 'store', 'By month', 'month', '[["Month","month"],["Sales","number"],["Amount","money"],["Refunds","money"],["Net","money"]]'),
    (5::smallint, 'store', 'Items sold', 'day', '[["Date","date"],["Product","text"],["Unit","text"],["Qty","number"],["Amount","money"]]'),
    (6::smallint, 'store', 'Sales', 'day', '[["Receipt","text"],["Date","date"],["Time","text"],["Seller","text"],["Paid by","text"],["Total","money"],["Refunded","money"],["Status","text"]]'),
    (7::smallint, 'store', 'Cash drawer', 'day', '[["Date","date"],["Opening","money"],["Should be","money"],["Counted","money"],["Over or short","money"],["Status","text"]]'),
    (8::smallint, 'store', 'Products', 'now', '[["SKU","text"],["Name","text"],["Category","text"],["Unit","text"],["Price","money"],["In stock","number"],["Low at","number"],["Active","text"]]'),
    (9::smallint, 'store', 'Attendance', 'day', '[["Date","date"],["Store","text"],["Name","text"],["In","text"],["Out","text"],["Day","text"],["Late (min)","number"]]'),
    (10::smallint, 'store', 'Days worked', 'month', '[["Month","month"],["Store","text"],["Name","text"],["Days","number"],["Late","number"],["Absent","number"]]'),
    (11::smallint, 'private', 'Utang', 'now', '[["Customer","text"],["Limit","money"],["Owes","money"],["0–30 days","money"],["31–60 days","money"],["61–90 days","money"],["Over 90 days","money"]]'),
    (12::smallint, 'private', 'Payroll', 'whole', '[["Store","text"],["First day","date"],["Last day","date"],["Name","text"],["Daily rate","money"],["Days","number"],["Gross","money"],["Late","money"],["Additions","money"],["Deductions","money"],["Net","money"],["Paid on","date"],["Method","text"],["Status","text"]]'),
    (13::smallint, 'private', 'Costs', 'now', '[["SKU","text"],["Product","text"],["Price","money"],["Average cost","money"]]')
  ) as l (tab, kind, name, span, columns);
$$;

-- Google counts days from Dec 30, 1899. A number sorts and is never read as a formula.
create function private.sheet_day(p_day date) returns jsonb
language sql immutable set search_path = ''
as $$ select coalesce(to_jsonb(p_day - date '1899-12-30'), '""'::jsonb) $$;

create function private.sheet_time(p_at timestamptz) returns text
language sql stable set search_path = ''
as $$ select coalesce(to_char(p_at at time zone 'Asia/Manila', 'FMHH12:MI AM'), '') $$;

create function private.sheet_method(p_method text) returns text
language sql immutable set search_path = ''
as $$ select case p_method when 'cash' then 'Cash' when 'gcash' then 'GCash' when 'maya' then 'Maya' when 'credit' then 'Utang' else '' end $$;

-- The sales of some days as Reports adds them up (REP-02): completed sales, and refunds apart on
-- the day they were given back.
create function private.sheet_totals(p_branch text, p_from date, p_to date)
returns table (day date, sales bigint, amount numeric, refunds numeric)
language sql
stable
set search_path = ''
as $$
  select n.day, sum(n.sales), coalesce(sum(n.amount) filter (where n.sales = 1), 0), coalesce(-sum(n.amount) filter (where n.sales = 0), 0)
  from private.net_sales(p_branch, p_from::timestamp at time zone 'Asia/Manila', (p_to + 1)::timestamp at time zone 'Asia/Manila') n
  group by n.day;
$$;

-- The Summary tab's figures for some days, the same as owner_report()'s totals and profit (REP-03).
create function private.sheet_summary(p_branch text, p_from date, p_to date)
returns table (line integer, label text, value numeric)
language sql
stable
set search_path = ''
as $$
  with span as (
    select p_from::timestamp at time zone 'Asia/Manila' as a, (p_to + 1)::timestamp at time zone 'Asia/Manila' as z
  ),
  sold as (
    select s.id, s.total, s.discount_total from public.sales s, span
    where s.branch_id = p_branch and s.status = 'completed' and s.created_at >= span.a and s.created_at < span.z
  ),
  lines as (select i.line_total, i.qty, i.unit_cost from sold join public.sale_items i on i.sale_id = sold.id),
  paid as (select p.method, sum(p.amount) as amount from sold join public.sale_payments p on p.sale_id = sold.id group by p.method),
  back as (
    select r.refund_amount, r.items from public.returns r, span
    where r.branch_id = p_branch and r.created_at >= span.a and r.created_at < span.z
  ),
  back_items as (
    select (x ->> 'refund')::numeric as refund, (x ->> 'qty')::numeric as qty, (x ->> 'unitCost')::numeric as unit_cost,
      x ->> 'condition' as condition
    from back, jsonb_array_elements(back.items) x
  ),
  sums as (
    select (select coalesce(sum(total), 0) from sold) as sales, (select count(*) from sold) as count,
      (select coalesce(sum(discount_total), 0) from sold) as discounts,
      (select coalesce(sum(refund_amount), 0) from back) as refunds,
      (select coalesce(sum(line_total), 0) - coalesce(round(sum(qty * unit_cost), 2), 0) from lines)
        - (select coalesce(sum(refund), 0) - coalesce(round(sum(qty * unit_cost) filter (where condition = 'stock'), 2), 0) from back_items) as gross,
      (select count(*) from lines where unit_cost is null) as no_cost
  )
  select v.line, v.label, v.value from sums, lateral (values
    (1, 'Net sales', sums.sales - sums.refunds), (2, 'Number of sales', sums.count), (3, 'Sales', sums.sales),
    (4, 'Discounts', sums.discounts), (5, 'Refunds', sums.refunds),
    (6, 'Cash', coalesce((select amount from paid where method = 'cash'), 0)),
    (7, 'GCash', coalesce((select amount from paid where method = 'gcash'), 0)),
    (8, 'Maya', coalesce((select amount from paid where method = 'maya'), 0)),
    (9, 'Utang', coalesce((select amount from paid where method = 'credit'), 0)),
    (10, 'Gross profit', sums.gross), (11, 'Sale lines without a cost', sums.no_cost)
  ) as v (line, label, value);
$$;

-- ---- The rows of one tab, as they are now ----------------------------------------------------------------------

-- p_from..p_to are whole days, weeks (from Monday) or months, as the tab's span needs; `place` is
-- the order among the rows of one day. Cells are text and numbers, never null: Google skips a null
-- and would keep the old value.
create function private.sheet_source(p_branch text, p_tab smallint, p_from date, p_to date, p_today date)
returns table (day date, row_key text, place bigint, cells jsonb)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_start timestamptz := p_from::timestamp at time zone 'Asia/Manila';
  v_end timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Manila';
  v_main text := (select b.name from public.branches b where b.id = p_branch);
begin
  case p_tab
  when 1 then
    return query
      select p_from, '0', 0::bigint, jsonb_build_array('Day', to_char(p_today, 'Mon FMDD, YYYY'), to_char(p_today, 'Mon YYYY'))
      union all
      select p_from, d.line::text, d.line::bigint, jsonb_build_array(d.label, d.value, m.value)
      from private.sheet_summary(p_branch, p_today, p_today) d
      join private.sheet_summary(p_branch, date_trunc('month', p_today)::date, p_today) m using (line);
  when 2, 3, 4 then
    return query
      select g.day, '', 0::bigint, jsonb_build_array(private.sheet_day(g.day), sum(g.sales), sum(g.amount), sum(g.refunds), sum(g.amount) - sum(g.refunds))
      from (
        select case p_tab when 2 then t.day when 3 then date_trunc('week', t.day)::date else date_trunc('month', t.day)::date end as day,
          t.sales, t.amount, t.refunds
        from private.sheet_totals(p_branch, p_from, p_to) t
      ) g group by g.day;
  when 5 then
    -- REP-04: a product under its name and unit of now.
    return query
      select g.day, g.product_id::text, row_number() over (partition by g.day order by g.amount desc, p.name, g.product_id),
        jsonb_build_array(private.sheet_day(g.day), p.name, p.unit, g.qty, g.amount)
      from (
        select (s.created_at at time zone 'Asia/Manila')::date as day, i.product_id, sum(i.qty) as qty, sum(i.line_total) as amount
        from public.sales s join public.sale_items i on i.sale_id = s.id
        where s.branch_id = p_branch and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
        group by 1, 2
      ) g join public.products p on p.id = g.product_id;
  when 6 then
    return query
      select (s.created_at at time zone 'Asia/Manila')::date, s.id::text, row_number() over (order by s.created_at, s.receipt_no),
        jsonb_build_array(s.receipt_no, private.sheet_day((s.created_at at time zone 'Asia/Manila')::date), private.sheet_time(s.created_at),
          s.salesperson_name, coalesce(pay.methods, ''), s.total, coalesce(back.amount, 0),
          case when s.status = 'voided' then 'Voided' when s.status = 'corrected' then 'Corrected'
            when back.qty is null then 'Done' when back.qty >= sold.qty then 'Returned' else 'Part returned' end)
      from public.sales s
      left join lateral (
        select string_agg(x.label, ' + ' order by x.first) as methods
        from (select private.sheet_method(p.method) as label, min(p.line_no) as first from public.sale_payments p where p.sale_id = s.id group by p.method) x
      ) pay on true
      left join lateral (select sum(i.qty) as qty from public.sale_items i where i.sale_id = s.id) sold on true
      left join (
        select r.sale_id, sum(r.refund_amount) as amount, sum((select sum((x ->> 'qty')::numeric) from jsonb_array_elements(r.items) x)) as qty
        from public.returns r where r.branch_id = p_branch and r.created_at >= v_start group by r.sale_id
      ) back on back.sale_id = s.id
      where s.branch_id = p_branch and s.created_at >= v_start and s.created_at < v_end;
  when 7 then
    -- What should be in an open drawer is nobody's to see before the count (SHIFT-03).
    return query
      select d.business_date, d.id::text, 0::bigint,
        jsonb_build_array(private.sheet_day(d.business_date), d.opening_cash,
          case when d.status = 'closed' then coalesce(to_jsonb(d.expected_cash), '""') else '""' end,
          case when d.status = 'closed' then coalesce(to_jsonb(d.counted_cash), '""') else '""' end,
          case when d.status = 'closed' then coalesce(to_jsonb(d.over_short), '""') else '""' end,
          case d.status when 'open' then 'Open' when 'closed' then 'Counted' else 'Not counted' end)
      from public.drawer_sessions d where d.branch_id = p_branch and d.business_date between p_from and p_to;
  when 8, 13 then
    -- A list of now: its lines are simply 1, 2, 3, so the key is the place.
    return query
      select p_from, l.n::text, l.n, l.cells
      from (
        select row_number() over (order by lower(p.name), p.sku) as n,
          case when p_tab = 8
            then jsonb_build_array(p.sku, p.name, coalesce(c.name, ''), p.unit, p.sell_price, p.stock_qty, p.reorder_level, case when p.active then 'Yes' else 'No' end)
            else jsonb_build_array(p.sku, p.name, p.sell_price, k.cost_price) end as cells
        from public.products p
        left join public.categories c on c.id = p.category_id
        left join public.product_costs k on k.product_id = p.id
        where p.branch_id = p_branch and (p_tab = 8 or (p.active and k.cost_price is not null))
      ) l;
  when 9 then
    return query
      select d.day, d.user_id::text, row_number() over (partition by d.day order by w.name nulls first, lower(d.name), d.user_id),
        jsonb_build_array(private.sheet_day(d.day), coalesce(w.name, v_main), d.name, private.sheet_time(d.in_at),
          private.sheet_time(d.out_at) || case when (d.out_at at time zone 'Asia/Manila')::date > d.day then ' (next day)' else '' end,
          case d.state
            when 'done' then case a.day_type when 'whole' then 'Whole day' when 'morning_half' then 'Morning half day'
              when 'afternoon_half' then 'Afternoon half day' else 'Clocked out' end
            when 'in' then 'In' when 'no_out' then 'No time out' when 'absent' then 'Absent' when 'rest' then 'Rest day' else 'Not in yet' end,
          d.late_minutes)
      from private.people_days(p_branch, p_from, p_to) d
      left join public.work_places w on w.id = d.place_id
      left join public.attendance a on a.user_id = d.user_id and a.work_date = d.day
      where d.state <> 'none';
  when 10 then
    return query
      select g.month, g.user_id::text, row_number() over (partition by g.month order by w.name nulls first, lower(g.name), g.user_id),
        jsonb_build_array(private.sheet_day(g.month), coalesce(w.name, v_main), g.name, g.days, g.late, g.absent)
      from (
        select date_trunc('month', d.day)::date as month, d.user_id, d.name, d.place_id,
          coalesce(sum(a.day_credit) filter (where d.state = 'done'), 0) as days,
          count(*) filter (where d.state = 'done' and d.late_minutes > 0) as late,
          count(*) filter (where d.state = 'absent') as absent
        from private.people_days(p_branch, p_from, p_to) d
        left join public.attendance a on a.user_id = d.user_id and a.work_date = d.day
        where d.state <> 'none'
        group by 1, 2, 3, 4
      ) g left join public.work_places w on w.id = g.place_id;
  when 11 then
    return query
      select p_from, l.n::text, l.n, l.cells
      from (
        select row_number() over (order by c.balance desc, lower(c.name)) as n,
          jsonb_build_array(c.name, c.credit_limit, c.balance, coalesce(a.d30, 0), coalesce(a.d60, 0), coalesce(a.d90, 0), coalesce(a.over, 0)) as cells
        from public.customers c left join private.credit_aging(p_branch) a on a.customer_id = c.id
        where c.branch_id = p_branch and c.balance > 0
      ) l;
  when 12 then
    -- Finished runs, and one that was finished before and is open again.
    return query
      select p_from, r.id || ' ' || s.user_id, row_number() over (order by r.period_end, w.name nulls first, lower(s.user_name), r.id, s.user_id),
        jsonb_build_array(coalesce(w.name, v_main), private.sheet_day(r.period_start), private.sheet_day(r.period_end), s.user_name,
          coalesce(to_jsonb(s.daily_rate), '""'), s.day_credit, s.gross, s.late_deduction, s.additions, s.deductions, s.net,
          private.sheet_day(s.paid_on), private.sheet_method(s.paid_method), case r.status when 'finalized' then 'Finished' else 'Reopened' end)
      from public.payroll_runs r
      join public.payslips s on s.run_id = r.id
      left join public.work_places w on w.id = r.place_id
      where r.branch_id = p_branch and r.period_end between p_from and p_to and (r.status = 'finalized' or r.reopened_at is not null);
  end case;
end;
$$;

-- ---- Keeping the rows up to date -----------------------------------------------------------------------------------

-- Works one tab out again for these days: a new row takes the next line, a changed one waits again
-- on its own line, and one that is gone from the app is emptied.
create function private.sheet_put(p_file private.sheet_files, p_tab smallint, p_from date, p_to date, p_today date)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_blank jsonb := (select jsonb_agg(''::text) from private.sheet_layout() l, jsonb_array_elements(l.columns) where l.tab = p_tab);
begin
  with source as materialized (
    select s.day, md5(s.row_key)::uuid as row_key, s.place, s.cells, md5(s.cells::text)::uuid as hash
    from private.sheet_source(p_file.branch_id, p_tab, p_from, p_to, p_today) s
  ),
  known as materialized (
    select r.day, r.row_key, r.hash from private.sheet_rows r
    where r.file_id = p_file.id and r.tab = p_tab and r.day between p_from and p_to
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
    (select coalesce(max(r.row_no), 1) from private.sheet_rows r where r.file_id = p_file.id and r.tab = p_tab)
      + row_number() over (order by s.day, s.place, s.row_key),
    s.day, s.row_key, s.hash, s.cells
  from source s
  where not exists (select 1 from known k where k.day = s.day and k.row_key = s.row_key);
end;
$$;

-- Called by the timer about every 5 minutes. Looks at today, yesterday and the days something
-- changed on since the last time; and once a day at the whole year, two weeks at a time, for what
-- leaves no time behind (a new name, a cleared day). Without files it does nothing.
create function private.sheet_refresh(p_today date default private.manila_today())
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

-- ---- The server function's two calls -----------------------------------------------------------------------------------

-- What waits, oldest line first, with everything needed to write it.
create function private.sheet_batch(p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with waiting as (
    select r.file_id, r.tab, r.row_no, r.hash, r.cells from private.sheet_rows r
    where r.cells is not null order by r.file_id, r.tab, r.row_no limit least(greatest(p_limit, 1), 5000) + 1
  ),
  batch as (select * from waiting order by file_id, tab, row_no limit least(greatest(p_limit, 1), 5000))
  select jsonb_build_object(
    'files', coalesce((select jsonb_agg(jsonb_build_object('file', f.id, 'year', f.year, 'store', f.store_id, 'private', f.private_id) order by f.id)
      from private.sheet_files f where f.id in (select b.file_id from batch b)), '[]'::jsonb),
    'tabs', (select jsonb_agg(jsonb_build_object('tab', l.tab, 'kind', l.kind, 'name', l.name, 'columns', l.columns) order by l.tab) from private.sheet_layout() l),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('file', b.file_id, 'tab', b.tab, 'row', b.row_no, 'hash', b.hash, 'cells', b.cells)
      order by b.file_id, b.tab, b.row_no) from batch b), '[]'::jsonb),
    'more', (select count(*) from waiting) > (select count(*) from batch)
  );
$$;

-- Google took these. A row that changed meanwhile has another hash and keeps waiting.
create function private.sheet_sent(p_rows jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count bigint;
begin
  with taken as (
    select x.file, x.tab, x."row", x.hash from jsonb_to_recordset(p_rows) as x (file smallint, tab smallint, "row" integer, hash uuid)
  ),
  done as (
    update private.sheet_rows r set cells = null from taken t
    where r.file_id = t.file and r.tab = t.tab and r.row_no = t."row" and r.hash = t.hash and r.cells is not null
    returning r.file_id
  )
  select count(*) into v_count from done;
  update private.sheet_files f set good_at = now()
  where f.id in (select (x ->> 'file')::smallint from jsonb_array_elements(p_rows) x);
  return v_count;
end;
$$;

create function public.sheet_batch(p_limit integer default 1000)
returns jsonb language sql stable set search_path = ''
as $$ select private.sheet_batch(p_limit); $$;

create function public.sheet_sent(p_rows jsonb)
returns bigint language sql set search_path = ''
as $$ select private.sheet_sent(p_rows); $$;

-- ---- Connecting the two files, once each January ---------------------------------------------------------------------------

-- Run by hand in the SQL editor: nobody signed in to the app can call it. Takes the links or the ids.
-- Another file for the same year gets everything again from the top.
create function private.sheet_connect(p_branch text, p_year integer, p_store text, p_private text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_store text := coalesce(substring(p_store from '/spreadsheets/d/([A-Za-z0-9_-]+)'), btrim(p_store));
  v_private text := coalesce(substring(p_private from '/spreadsheets/d/([A-Za-z0-9_-]+)'), btrim(p_private));
begin
  if p_year is null or p_year not between 2026 and 2100
    or coalesce(v_store !~ '^[A-Za-z0-9_-]{20,100}$', true) or coalesce(v_private !~ '^[A-Za-z0-9_-]{20,100}$', true)
    or not exists (select 1 from public.branches b where b.id = p_branch)
  then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Payroll in the file the Owner can open would be a leak.
  if v_store = v_private or exists (
    select 1 from private.sheet_files f
    where (f.branch_id, f.year) <> (p_branch, p_year) and (f.store_id in (v_store, v_private) or f.private_id in (v_store, v_private))
  ) or exists (
    select 1 from private.sheet_files f
    where (f.branch_id, f.year) = (p_branch, p_year) and (f.store_id = v_private or f.private_id = v_store)
  ) then
    raise exception 'same_file' using errcode = '22023';
  end if;
  if exists (select 1 from private.sheet_files f
    where (f.branch_id, f.year, f.store_id, f.private_id) = (p_branch, p_year, v_store, v_private)) then
    return;
  end if;
  delete from private.sheet_files f where f.branch_id = p_branch and f.year = p_year;
  insert into private.sheet_files (branch_id, year, store_id, private_id, check_from)
  values (p_branch, p_year, v_store, v_private, make_date(p_year, 1, 1));
end;
$$;

-- ---- Who may call what -------------------------------------------------------------------------------------------------------

revoke execute on function private.people_days(text, date, date, uuid), private.sheet_layout(), private.sheet_day(date),
  private.sheet_time(timestamptz), private.sheet_method(text), private.sheet_totals(text, date, date),
  private.sheet_summary(text, date, date), private.sheet_source(text, smallint, date, date, date),
  private.sheet_put(private.sheet_files, smallint, date, date, date), private.sheet_refresh(date),
  private.sheet_batch(integer), private.sheet_sent(jsonb), private.sheet_connect(text, integer, text, text),
  public.sheet_batch(integer), public.sheet_sent(jsonb)
  from public, anon, authenticated, service_role;
-- Only the server function, with the service role.
grant execute on function private.sheet_batch(integer), private.sheet_sent(jsonb), public.sheet_batch(integer), public.sheet_sent(jsonb)
  to service_role;
