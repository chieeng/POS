-- SYS-05 (the owner's decision of Jan 1, 2027): everything the app's CSV files hold is in the
-- Google Sheet too. Money of the staff, costs and customers go to the private file only.
--
-- The tabs keep their numbers and the new ones count on, so a file made before this is never
-- written wrongly: its new tabs are missing, and it waits until two new files are connected.

-- ---- The tabs, in the order Google shows them -------------------------------------------------------------

create or replace function private.sheet_layout()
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
    (14::smallint, 'store', 'By seller', 'day', '[["Date","date"],["Seller","text"],["Sales","number"],["Amount","money"]]'),
    (15::smallint, 'store', 'By payment', 'day', '[["Date","date"],["Paid by","text"],["Sales","number"],["Amount","money"]]'),
    (5::smallint, 'store', 'Items sold', 'day', '[["Date","date"],["Product","text"],["Unit","text"],["Qty","number"],["Amount","money"]]'),
    (6::smallint, 'store', 'Sales', 'day', '[["Receipt","text"],["Date","date"],["Time","text"],["Seller","text"],["Paid by","text"],["Total","money"],["Refunded","money"],["Status","text"]]'),
    (7::smallint, 'store', 'Cash drawer', 'day', '[["Date","date"],["Opening","money"],["Should be","money"],["Counted","money"],["Over or short","money"],["Status","text"]]'),
    (8::smallint, 'store', 'Products', 'now', '[["SKU","text"],["Name","text"],["Category","text"],["Unit","text"],["Price","money"],["In stock","number"],["Low at","number"],["Active","text"]]'),
    (9::smallint, 'store', 'Attendance', 'day', '[["Date","date"],["Store","text"],["Name","text"],["In","text"],["Out","text"],["Day","text"],["Day credit","number"],["Late (min)","number"],["Early out (min)","number"],["Overtime (min)","number"]]'),
    (10::smallint, 'store', 'Days worked', 'month', '[["Month","month"],["Store","text"],["Name","text"],["Days","number"],["Whole days","number"],["Morning half days","number"],["Afternoon half days","number"],["Late","number"],["Late (min)","number"],["Late (min) with no time out","number"],["Times early out","number"],["Early out (min)","number"],["Overtime (min)","number"],["Absent","number"],["Rest days","number"],["No time out","number"]]'),
    (16::smallint, 'private', 'Profit', 'day', '[["Date","date"],["Goods sold","money"],["Cost of goods","money"],["Refunded","money"],["Cost back in stock","money"],["Gross profit","money"],["Sale lines without a cost","number"]]'),
    (17::smallint, 'private', 'Items cost', 'day', '[["Date","date"],["Product","text"],["Unit","text"],["Qty","number"],["Amount","money"],["Cost","money"]]'),
    (18::smallint, 'private', 'Drawer details', 'day', '[["Date","date"],["Time","text"],["Type","text"],["Reason or note","text"],["By","text"],["Amount","money"]]'),
    (11::smallint, 'private', 'Utang', 'now', '[["Customer","text"],["Phone","text"],["Limit","money"],["Owes","money"],["0–30 days","money"],["31–60 days","money"],["61–90 days","money"],["Over 90 days","money"]]'),
    (12::smallint, 'private', 'Payroll', 'whole', '[["Store","text"],["First day","date"],["Last day","date"],["Name","text"],["Daily rate","money"],["Days","number"],["Gross","money"],["Late","money"],["Additions","money"],["Deductions","money"],["Net","money"],["Paid on","date"],["Method","text"],["Reference","text"],["Status","text"]]'),
    (19::smallint, 'private', 'Month pay', 'month', '[["Month","month"],["Store","text"],["Name","text"],["Days to review","number"],["Flat late deductions","money"],["Late minutes to price","number"],["Pay before vale and additions","money"]]'),
    (20::smallint, 'private', 'Attendance pay', 'day', '[["Date","date"],["Store","text"],["Name","text"],["Late rule","text"],["Late deduction","money"],["Flags","text"],["Reason","text"]]'),
    (13::smallint, 'private', 'Costs', 'now', '[["SKU","text"],["Product","text"],["Price","money"],["Average cost","money"]]')
  ) as l (tab, kind, name, span, columns);
$$;

-- ---- Words -------------------------------------------------------------------------------------------------

create function private.sheet_peso(p_amount numeric) returns text
language sql immutable set search_path = ''
as $$ select case when p_amount < 0 then '−' else '' end || '₱' || to_char(abs(p_amount), 'FM999,999,999,990.00') $$;

create function private.sheet_signed(p_amount numeric) returns text
language sql immutable set search_path = ''
as $$ select case when p_amount < 0 then '' else '+' end || private.sheet_peso(p_amount) $$;

-- "1.25 kg", "2".
create function private.sheet_qty(p_qty numeric, p_unit text) returns text
language sql immutable set search_path = ''
as $$ select trim_scale(p_qty)::text || case when p_unit in ('kg', 'L') then ' ' || p_unit else '' end $$;

-- "cash", "GCash · ref GC777".
create function private.sheet_paid(p_method text, p_reference text, p_cash text) returns text
language sql immutable set search_path = ''
as $$ select concat_ws(' · ', case p_method when 'cash' then 'cash, ' || p_cash else private.sheet_method(p_method) end, 'ref ' || p_reference) $$;

create function private.sheet_result(p_over_short numeric) returns text
language sql immutable set search_path = ''
as $$ select case when p_over_short = 0 then 'Exact' when p_over_short < 0 then 'Short ' || private.sheet_peso(-p_over_short) else 'Over ' || private.sheet_peso(p_over_short) end $$;

-- A drawer counted on a later day than its own.
create function private.sheet_counted_later(p_day date, p_at timestamptz) returns text
language sql stable set search_path = ''
as $$
  select case when (p_at at time zone 'Asia/Manila')::date > p_day
    then 'Counted later (' || to_char(p_at at time zone 'Asia/Manila', 'Mon FMDD') || ', ' || private.sheet_time(p_at) || ')' end;
$$;

-- A day's flags as the attendance CSV says them.
create function private.sheet_flags(p_day public.attendance) returns text
language sql immutable set search_path = ''
as $$
  select coalesce(string_agg(case f.flag
    when 'location_not_read' then 'Location not read'
    when 'location_not_verified' then 'Location not verified' || coalesce(': ' || nullif(concat_ws(', ',
      to_char(r.distance, 'FM999,999,990') || ' m away', 'accuracy ' || to_char(round(r.accuracy), 'FM999,999,990') || ' m'), ''), '')
    when 'store_location_not_set' then 'Store location not set'
    when 'sent_late' then 'Sent from this phone later'
    when 'clock_ahead' then 'Phone clock was ahead'
    when 'edited' then 'Changed by the Admin'
    else f.flag end, '; ' order by f.n), '')
  from unnest(p_day.flags) with ordinality as f (flag, n)
  -- The reading that was poor: a good time in never stands for a poor time out.
  cross join lateral (select p_day.out_location = 'not_verified'
    and (p_day.in_location is distinct from 'not_verified' or p_day.in_distance_m is null) as at_out) o
  cross join lateral (select case when o.at_out then p_day.out_distance_m else p_day.in_distance_m end as distance,
    (case when o.at_out then p_day.out_accuracy_m else p_day.in_accuracy_m end)::numeric as accuracy) r;
$$;

-- ---- Profit by day, the same as owner_report()'s profit (REP-03) ----------------------------------------------

create function private.sheet_profit(p_branch text, p_from date, p_to date)
returns table (day date, goods numeric, cost numeric, refunded numeric, back numeric, no_cost bigint)
language sql
stable
set search_path = ''
as $$
  with span as (
    select p_from::timestamp at time zone 'Asia/Manila' as a, (p_to + 1)::timestamp at time zone 'Asia/Manila' as z
  ),
  sold as (
    select (s.created_at at time zone 'Asia/Manila')::date as day, sum(i.line_total) as goods,
      coalesce(round(sum(i.qty * i.unit_cost), 2), 0) as cost, count(*) filter (where i.unit_cost is null) as no_cost
    from span, public.sales s join public.sale_items i on i.sale_id = s.id
    where s.branch_id = p_branch and s.status = 'completed' and s.created_at >= span.a and s.created_at < span.z
    group by 1
  ),
  returned as (
    select (r.created_at at time zone 'Asia/Manila')::date as day, sum((x ->> 'refund')::numeric) as refunded,
      coalesce(round(sum((x ->> 'qty')::numeric * (x ->> 'unitCost')::numeric) filter (where x ->> 'condition' = 'stock'), 2), 0) as back
    from span, public.returns r cross join jsonb_array_elements(r.items) x
    where r.branch_id = p_branch and r.created_at >= span.a and r.created_at < span.z
    group by 1
  )
  select day, coalesce(s.goods, 0), coalesce(s.cost, 0), coalesce(r.refunded, 0), coalesce(r.back, 0), coalesce(s.no_cost, 0)
  from sold s full join returned r using (day);
$$;

-- ---- The drawer's report, line by line (SHIFT-04) -------------------------------------------------------------

-- As the drawer's CSV, without what other tabs hold: should be, counted and over or short (Cash
-- drawer), the methods (By payment) and the sellers (By seller). While a drawer is open, an
-- earlier count and its result stay out: the next count is blind (SHIFT-03).
create function private.sheet_drawer(p_branch text, p_from date, p_to date)
returns table (day date, row_key text, place bigint, cells jsonb)
language sql
stable
set search_path = ''
as $$
  with drawers as (
    select d.*, d.business_date::timestamp at time zone 'Asia/Manila' as a, (d.business_date + 1)::timestamp at time zone 'Asia/Manila' as z
    from public.drawer_sessions d where d.branch_id = p_branch and d.business_date between p_from and p_to
  ),
  sold as materialized (
    select d.id as drawer, s.* from drawers d join public.sales s on s.session_id = d.id
  ),
  kept as (select * from sold where status in ('completed', 'corrected') and correction_of is null),
  -- Cash belongs to its drawer; the rest to the drawer of its day.
  fixed as materialized (
    select d.id as drawer, c.*, s.receipt_no, s.salesperson_name from drawers d
    join public.sale_corrections c on c.branch_id = p_branch and (c.session_id = d.id or (c.session_id is null and c.created_at >= d.a and c.created_at < d.z))
    join public.sales s on s.id = c.sale_id
  ),
  returned as materialized (
    select d.id as drawer, r.*, s.receipt_no from drawers d
    join public.returns r on r.branch_id = p_branch and (r.session_id = d.id or (r.session_id is null and r.created_at >= d.a and r.created_at < d.z))
    join public.sales s on s.id = r.sale_id
  ),
  wallet as (
    select d.id as drawer, m.method, m.label,
      (select coalesce(sum(p.amount), 0) from kept k join public.sale_payments p on p.sale_id = k.id where k.drawer = d.id and p.method = m.method) as paid,
      (select coalesce(sum(r.refund_amount), 0) from returned r where r.drawer = d.id and r.refund_method = m.method) as refunded,
      (select coalesce(sum((e ->> 'amount')::numeric), 0) from fixed f, jsonb_array_elements(f.ewallet_changes) e
        where f.drawer = d.id and e ->> 'method' = m.method) as fixed
    from drawers d, (values ('gcash', 'GCash'), ('maya', 'Maya')) m (method, label)
  ),
  lines as (
    select d.id as drawer, 'opened' as key, 1 as part, d.opened_at as at, 'Opened' as type,
      concat_ws(' · ', 'Counted ' || case when d.opening_counts is not null then coalesce((
        select string_agg('₱' || to_char(c.key::numeric, 'FM9,999') || ' × ' || c.value, ', ' order by c.key::numeric desc)
        from jsonb_each_text(d.opening_counts) c where c.value::numeric > 0), 'nothing') end, d.opening_reason) as note,
      d.opened_by_name as who, d.opening_cash as amount
    from drawers d
    union all
    select d.id, 'entry ' || e.id, 1, e.created_at, case e.type when 'cash_in' then 'Cash in' else 'Cash out' end,
      concat_ws(' · ', case e.reason when 'supplier_payment' then 'Supplier payment' when 'expense' then 'Expense'
        when 'owner_withdrawal' then 'Admin withdrawal' when 'change_fund' then 'Change fund' else 'Other' end, e.note),
      e.user_name, case e.type when 'cash_in' then e.amount else -e.amount end
    from drawers d join public.drawer_entries e on e.session_id = d.id
    union all
    select d.id, 'event ' || l.id, 1, l.created_at, case l.action when 'drawer.reopen' then 'Reopened' else 'Closed' end,
      case when l.action = 'drawer.reopen' then coalesce('Reason: ' || l.reason, '') else concat_ws(' · ',
        case when d.status <> 'open' then private.sheet_result((l.after ->> 'overShort')::numeric) end,
        private.sheet_counted_later(d.business_date, l.created_at),
        case when d.status <> 'open' and (l.after ->> 'waitingCash')::numeric > 0 then private.sheet_peso((l.after ->> 'waitingCash')::numeric)
          || ' in cash sales were made ' || to_char(l.created_at at time zone 'Asia/Manila', 'Mon FMDD') || ' before this count' end,
        l.reason) end,
      p.display_name, case when l.action = 'drawer.close' and d.status <> 'open' then (l.after ->> 'counted')::numeric end
    from drawers d
    join public.audit_logs l on l.target_type = 'drawer' and l.target_id = d.id::text and l.action in ('drawer.close', 'drawer.reopen')
    left join public.profiles p on p.id = l.actor_id
    union all
    -- A close the audit log does not hold: the drawer's own row still says it.
    select d.id, 'closed', 1, d.closed_at, 'Closed',
      concat_ws(' · ', private.sheet_result(d.over_short), private.sheet_counted_later(d.business_date, d.closed_at), d.closing_note),
      d.closed_by_name, d.counted_cash
    from drawers d
    where d.status = 'closed' and not exists (select 1 from public.audit_logs l
      where l.target_type = 'drawer' and l.target_id = d.id::text and l.action = 'drawer.close')
    union all
    select d.id, 'not counted', 1, d.closed_at, 'Not counted',
      case when d.closed_by_name is null then 'Closed when the next drawer opened'
        else 'Closed when ' || d.closed_by_name || ' opened ' || to_char(d.closed_at at time zone 'Asia/Manila', 'Mon FMDD') || '''s drawer' end, null, null
    from drawers d where d.status = 'not_counted'
    union all
    select d.id, 'utang ' || l.id, 1, l.created_at,
      case l.type when 'payment' then 'Utang paid by ' else 'Utang money given back to ' end || c.name,
      private.sheet_paid(l.method, l.reference, case l.type when 'payment' then 'into the drawer' else 'out of the drawer' end),
      l.user_name, case l.type when 'payment' then coalesce(l.cash_amount, -l.amount) else -coalesce(l.cash_amount, l.amount) end
    from drawers d
    join public.credit_ledger l on l.branch_id = p_branch and l.type in ('payment', 'refund')
      and (l.session_id = d.id or (l.session_id is null and l.created_at >= d.a and l.created_at < d.z))
    join public.customers c on c.id = l.customer_id
    union all
    -- The sales to check (POS-09): this drawer's, and the corrected copies of its corrections.
    select f.drawer, 'check ' || f.id, 1, null, 'Check ' || f.receipt_no,
      concat_ws(' · ', f.salesperson_name, (
        select string_agg(case x.flag when 'late' then 'Late: made on an earlier day' when 'price_changed' then 'Price differed from the store''s'
          when 'settings_changed' then 'Rounding or VAT setting differed' when 'product_inactive' then 'Product was turned off'
          when 'discount_changed' then 'Discount differed from the preset' when 'deal_changed' then 'Deal no longer added up'
          when 'stock_negative' then 'Stock went below zero' when 'duplicate_reference' then 'Reference used on another sale'
          when 'clock_ahead' then 'Phone''s clock was ahead' else x.flag end, ', ' order by x.n)
        from unnest(f.flags) with ordinality as x (flag, n))), null, f.total
    from (
      select k.drawer, k.id, k.receipt_no, k.salesperson_name, k.flags, k.total from kept k
      union all
      select x.drawer, s.id, s.receipt_no, s.salesperson_name, s.flags, s.total from fixed x join public.sales s on s.id = x.new_sale_id
    ) f where f.flags <> '{}'
    union all
    select v.drawer, 'void ' || v.id, 1, v.voided_at, 'Voided ' || v.receipt_no,
      concat_ws(' · ', v.salesperson_name, case when p.cash > 0 then private.sheet_peso(p.cash) || ' cash back' end,
        case when p.wallet > 0 then private.sheet_peso(p.wallet) || ' GCash/Maya sent back' || coalesce(', ref ' || v.void_refund_reference, '') end,
        case when p.credit > 0 then private.sheet_peso(p.credit) || ' off what ' || coalesce(v.customer_name, 'the customer') || ' owes' end,
        'Reason: ' || v.void_reason),
      v.voided_by_name, -v.total
    from sold v
    cross join lateral (
      select coalesce(sum(p.amount) filter (where p.method = 'cash'), 0) as cash, coalesce(sum(p.amount) filter (where p.method in ('gcash', 'maya')), 0) as wallet,
        coalesce(sum(p.amount) filter (where p.method = 'credit'), 0) as credit
      from public.sale_payments p where p.sale_id = v.id
    ) p where v.status = 'voided'
    union all
    select r.drawer, 'return ' || r.id, 1, r.created_at, 'Return ' || r.receipt_no,
      concat_ws(' · ', (
        select string_agg(concat(x ->> 'name', ' × ', private.sheet_qty((x ->> 'qty')::numeric, x ->> 'unit'),
          case x ->> 'condition' when 'damaged' then ' damaged' else ' back to stock' end), ', ' order by n)
        from jsonb_array_elements(r.items) with ordinality as i (x, n)),
        case r.refund_method
          when 'cash' then private.sheet_peso(coalesce(r.cash_refund, r.refund_amount)) || ' cash from the drawer'
            || case when r.cash_refund <> r.refund_amount then ' (' || private.sheet_peso(r.refund_amount) || ' rounded)' else '' end
          when 'credit' then private.sheet_peso(r.refund_amount) || ' off the utang'
          else private.sheet_peso(r.refund_amount) || ' ' || private.sheet_method(r.refund_method) || coalesce(', ref ' || r.refund_reference, '') end,
        case when r.defective then 'defective' end, 'Reason: ' || r.reason),
      r.created_by_name, -r.refund_amount
    from returned r
    union all
    select r.drawer, 'damaged ' || r.id || ' ' || i.n, 2, r.created_at, 'Damaged ' || (i.x ->> 'name'),
      private.sheet_qty((i.x ->> 'qty')::numeric, i.x ->> 'unit') || ' from ' || r.receipt_no || ', written off at cost', null,
      -round((i.x ->> 'qty')::numeric * coalesce((i.x ->> 'unitCost')::numeric, 0), 2)
    from returned r cross join jsonb_array_elements(r.items) with ordinality as i (x, n) where i.x ->> 'condition' = 'damaged'
    union all
    select f.drawer, 'corrected ' || f.id, 1, f.created_at, 'Corrected ' || f.receipt_no,
      concat_ws(' · ', f.salesperson_name, private.sheet_peso(f.total_before) || ' → ' || private.sheet_peso(f.total_after), (
        select string_agg(concat(x ->> 'name', ' ', trim_scale((x ->> 'from')::numeric), ' → ', trim_scale((x ->> 'to')::numeric)), ', ' order by n)
        from jsonb_array_elements(f.items) with ordinality as i (x, n)),
        coalesce(nullif(concat_ws(' · ', case when f.cash_change <> 0 then private.sheet_signed(f.cash_change) || ' cash' end, (
          select string_agg(private.sheet_signed((e ->> 'amount')::numeric) || ' ' || private.sheet_method(e ->> 'method') || coalesce(', ref ' || (e ->> 'reference'), ''), ' · ' order by n)
          from jsonb_array_elements(f.ewallet_changes) with ordinality as i (e, n)),
          case when f.customer_before <> f.customer_after then 'utang moved from ' || f.customer_before || ' to ' || f.customer_after end,
          case when f.credit_change <> 0 then private.sheet_signed(f.credit_change) || ' utang'
            || case when f.customer_before <> f.customer_after then '' else ' (' || coalesce(f.customer_after, f.customer_before, '') || ')' end end), ''), 'No money moved'),
        'Reason: ' || f.reason),
      f.created_by_name, f.total_after - f.total_before
    from fixed f
    union all
    -- The day's sums that no other tab has.
    select x.drawer, x.key, 3, null, x.type, x.note, null, x.amount
    from drawers d cross join lateral (
      select d.id as drawer, 'sales' as key, 'Sales' as type, count(*) || case count(*) when 1 then ' sale' else ' sales' end as note, sum(k.total) as amount
      from kept k where k.drawer = d.id having count(*) > 0
      union all
      select d.id, 'deals', 'Deals', 'Package deals', sum(i.discount) from kept k join public.sale_items i on i.sale_id = k.id
      where k.drawer = d.id and i.deal_id is not null having sum(i.discount) > 0
      union all
      select d.id, 'discount', 'Discount', 'Preset discounts', sum(i.discount) from kept k join public.sale_items i on i.sale_id = k.id
      where k.drawer = d.id and i.discount_id is not null having sum(i.discount) > 0
      union all
      select d.id, 'refunds ' || w.method, w.label || ' refunds', 'Sent back by the Admin; ' || w.label || ' kept ' || private.sheet_peso(w.paid - w.refunded + w.fixed), -w.refunded
      from wallet w where w.drawer = d.id and w.refunded > 0
      union all
      select d.id, 'cash corrections', 'Cash from corrections', case when sum(f.cash_change) > 0 then 'Into the drawer' else 'Out of the drawer' end, sum(f.cash_change)
      from fixed f where f.drawer = d.id having sum(f.cash_change) <> 0
      union all
      select d.id, 'cash refunds', 'Cash refunds', 'Out of the drawer', -sum(r.cash_refund) from returned r where r.drawer = d.id having sum(r.cash_refund) > 0
    ) x
  )
  select d.business_date, d.id || ' ' || l.key, row_number() over (partition by d.business_date order by l.part, l.at nulls last, l.key),
    jsonb_build_array(private.sheet_day(coalesce((l.at at time zone 'Asia/Manila')::date, d.business_date)), private.sheet_time(l.at), l.type,
      coalesce(l.note, ''), coalesce(l.who, ''), coalesce(to_jsonb(l.amount), '""'))
  from lines l join drawers d on d.id = l.drawer;
$$;

-- ---- The rows of one tab, as they are now ----------------------------------------------------------------------

create or replace function private.sheet_source(p_branch text, p_tab smallint, p_from date, p_to date, p_today date)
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
  v_payroll boolean := private.feature_on(p_branch, 'payroll');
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
  when 14 then
    -- REP-02: under the seller's name of now.
    return query
      select g.day, g.salesperson_id::text, row_number() over (partition by g.day order by g.amount desc, p.display_name, g.salesperson_id),
        jsonb_build_array(private.sheet_day(g.day), p.display_name, g.sales, g.amount)
      from (
        select (s.created_at at time zone 'Asia/Manila')::date as day, s.salesperson_id, count(*) as sales, sum(s.total) as amount
        from public.sales s
        where s.branch_id = p_branch and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
        group by 1, 2
      ) g join public.profiles p on p.id = g.salesperson_id;
  when 15 then
    -- A sale paid in two ways counts under each.
    return query
      select g.day, g.method, row_number() over (partition by g.day order by g.amount desc, g.method),
        jsonb_build_array(private.sheet_day(g.day), private.sheet_method(g.method), g.sales, g.amount)
      from (
        select (s.created_at at time zone 'Asia/Manila')::date as day, p.method, count(distinct s.id) as sales, sum(p.amount) as amount
        from public.sales s join public.sale_payments p on p.sale_id = s.id
        where s.branch_id = p_branch and s.status = 'completed' and s.created_at >= v_start and s.created_at < v_end
        group by 1, 2
      ) g;
  when 16 then
    return query
      select p.day, '', 0::bigint, jsonb_build_array(private.sheet_day(p.day), p.goods, p.cost, p.refunded, p.back, p.goods - p.cost - p.refunded + p.back, p.no_cost)
      from private.sheet_profit(p_branch, p_from, p_to) p;
  when 18 then
    return query select d.day, d.row_key, d.place, d.cells from private.sheet_drawer(p_branch, p_from, p_to) d;
  when 5, 17 then
    -- REP-04: a product under its name and unit of now. Its cost only when every line has one.
    return query
      select g.day, g.product_id::text, row_number() over (partition by g.day order by g.amount desc, p.name, g.product_id),
        jsonb_build_array(private.sheet_day(g.day), p.name, p.unit, g.qty, g.amount)
          || case when p_tab = 17 then jsonb_build_array(coalesce(to_jsonb(g.cost), '""')) else '[]' end
      from (
        select (s.created_at at time zone 'Asia/Manila')::date as day, i.product_id, sum(i.qty) as qty, sum(i.line_total) as amount,
          case when bool_and(i.unit_cost is not null) then round(sum(i.qty * i.unit_cost), 2) end as cost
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
          case when d.state = 'done' then coalesce(to_jsonb(a.day_credit), '""') else '""' end, d.late_minutes,
          case when d.state = 'done' then to_jsonb(a.early_minutes) else '""' end, case when d.state = 'done' then to_jsonb(a.overtime_minutes) else '""' end)
      from private.people_days(p_branch, p_from, p_to) d
      left join public.work_places w on w.id = d.place_id
      left join public.attendance a on a.user_id = d.user_id and a.work_date = d.day
      where d.state <> 'none';
  when 10 then
    return query
      select g.month, g.user_id::text, row_number() over (partition by g.month order by w.name nulls first, lower(g.name), g.user_id),
        jsonb_build_array(private.sheet_day(g.month), coalesce(w.name, v_main), g.name, g.days, g.whole, g.morning, g.afternoon,
          g.late, g.late_min, g.open_late, g.early, g.early_min, g.overtime, g.absent, g.rest, g.no_out)
      from (
        select date_trunc('month', d.day)::date as month, d.user_id, d.name, d.place_id,
          coalesce(sum(a.day_credit) filter (where d.state = 'done'), 0) as days,
          count(*) filter (where d.state = 'done' and d.late_minutes > 0) as late,
          count(*) filter (where d.state = 'done' and a.day_type = 'whole') as whole,
          count(*) filter (where d.state = 'done' and a.day_type = 'morning_half') as morning,
          count(*) filter (where d.state = 'done' and a.day_type = 'afternoon_half') as afternoon,
          coalesce(sum(d.late_minutes) filter (where d.state = 'done'), 0) as late_min,
          coalesce(sum(d.late_minutes) filter (where d.state in ('in', 'no_out')), 0) as open_late,
          count(*) filter (where d.state = 'done' and a.early_minutes > 0) as early,
          coalesce(sum(a.early_minutes) filter (where d.state = 'done'), 0) as early_min,
          coalesce(sum(a.overtime_minutes) filter (where d.state = 'done'), 0) as overtime,
          count(*) filter (where d.state = 'absent') as absent,
          count(*) filter (where d.state = 'rest') as rest,
          count(*) filter (where d.state = 'no_out') as no_out
        from private.people_days(p_branch, p_from, p_to) d
        left join public.attendance a on a.user_id = d.user_id and a.work_date = d.day
        where d.state <> 'none'
        group by 1, 2, 3, 4
      ) g left join public.work_places w on w.id = g.place_id;
  when 19 then
    -- The attendance summary's money (ATT-14): as the payslip works it out, at the daily rate of
    -- now. Empty without a rate, and with Payroll turned off.
    return query
      select g.month, g.user_id::text, row_number() over (partition by g.month order by w.name nulls first, lower(g.name), g.user_id),
        jsonb_build_array(private.sheet_day(g.month), coalesce(w.name, v_main), g.name, g.review, g.flat, g.minutes,
          case when v_payroll then coalesce(to_jsonb(round(g.rate * g.credit, 2) - g.flat - g.by_minutes), '""') else '""' end)
      from (
        select date_trunc('month', d.day)::date as month, d.user_id, d.name, d.place_id, t.daily_rate as rate,
          count(*) filter (where a.kind = 'worked' and array_remove(a.flags, 'edited') <> '{}') as review,
          coalesce(sum(a.day_credit) filter (where d.state = 'done'), 0) as credit,
          coalesce(sum(round((a.rules ->> 'lateFlat')::numeric, 2)) filter (where l.priced and a.rules ->> 'lateRule' = 'flat'), 0) as flat,
          coalesce(sum(a.late_minutes) filter (where l.priced and a.rules ->> 'lateRule' = 'minutes'), 0) as minutes,
          coalesce(sum(round(t.daily_rate * a.late_minutes / nullif((a.rules ->> 'paidMinutesPerDay')::numeric, 0), 2))
            filter (where l.priced and a.rules ->> 'lateRule' = 'minutes'), 0) as by_minutes
        from private.people_days(p_branch, p_from, p_to) d
        left join public.attendance a on a.user_id = d.user_id and a.work_date = d.day
        left join public.pay_rates t on t.user_id = d.user_id
        cross join lateral (select d.state = 'done' and a.late_minutes > 0 as priced) l
        where d.state <> 'none'
        group by 1, 2, 3, 4, 5
      ) g left join public.work_places w on w.id = g.place_id;
  when 20 then
    -- Only the days that hold something: the rest is in the store file's Attendance.
    return query
      select a.work_date, a.user_id::text, row_number() over (partition by a.work_date order by w.name nulls first, lower(p.display_name), a.user_id),
        jsonb_build_array(private.sheet_day(a.work_date), coalesce(w.name, v_main), p.display_name,
          case when a.kind <> 'worked' then '' when a.rules ->> 'lateRule' = 'minutes' then 'Minutes (priced in payroll)'
            when a.rules ->> 'lateRule' = 'flat' then 'Flat amount' else 'None' end,
          case when a.out_at is null then '""' when a.late_minutes > 0 and a.rules ->> 'lateRule' = 'flat'
            then coalesce(a.rules -> 'lateFlat', '0') else '0' end,
          case when a.kind = 'worked' then private.sheet_flags(a) else '' end, coalesce(a.note, ''))
      from public.attendance a
      join public.profiles p on p.id = a.user_id and p.role <> 'viewer'
      left join public.work_places w on w.id = p.place_id
      where a.branch_id = p_branch and a.work_date between p_from and p_to and (a.kind = 'worked' or a.note is not null);
  when 11 then
    return query
      select p_from, l.n::text, l.n, l.cells
      from (
        select row_number() over (order by c.balance desc, lower(c.name)) as n,
          jsonb_build_array(c.name, coalesce(c.phone, ''), c.credit_limit, c.balance, coalesce(a.d30, 0), coalesce(a.d60, 0), coalesce(a.d90, 0), coalesce(a.over, 0)) as cells
        from public.customers c left join private.credit_aging(p_branch) a on a.customer_id = c.id
        where c.branch_id = p_branch and c.balance > 0
      ) l;
  when 12 then
    -- Finished runs, and one that was finished before and is open again.
    return query
      select p_from, r.id || ' ' || s.user_id, row_number() over (order by r.period_end, w.name nulls first, lower(s.user_name), r.id, s.user_id),
        jsonb_build_array(coalesce(w.name, v_main), private.sheet_day(r.period_start), private.sheet_day(r.period_end), s.user_name,
          coalesce(to_jsonb(s.daily_rate), '""'), s.day_credit, s.gross, s.late_deduction, s.additions, s.deductions, s.net,
          private.sheet_day(s.paid_on), private.sheet_method(s.paid_method), coalesce(s.paid_reference, ''),
          case r.status when 'finalized' then 'Finished' else 'Reopened' end)
      from public.payroll_runs r
      join public.payslips s on s.run_id = r.id
      left join public.work_places w on w.id = r.place_id
      where r.branch_id = p_branch and r.period_end between p_from and p_to and (r.status = 'finalized' or r.reopened_at is not null);
  end case;
end;
$$;

-- ---- The server function gets the tabs in the order above ---------------------------------------------------------

create or replace function private.sheet_claim(p_ticket text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
      -- `last` is the lowest line that reached Google, 0 for none.
      'tabs', (select jsonb_agg(jsonb_build_object('tab', l.tab, 'name', l.name, 'columns', l.columns,
          'last', coalesce((select max(r.row_no) from private.sheet_rows r where r.file_id = f.id and r.tab = l.tab and r.written), 0)) order by l.place)
        from private.sheet_layout() with ordinality as l (tab, kind, name, span, columns, place) where l.kind = h.kind)
    ) order by f.year desc, h.kind desc), '[]'::jsonb)
    from private.sheet_files f join private.sheet_health h on h.file_id = f.id
    where f.year = extract(year from private.manila_today())
      or (f.year = extract(year from private.manila_today()) - 1 and extract(month from private.manila_today()) <= 3)
  );
end;
$$;

-- ---- Who may call what -----------------------------------------------------------------------------------------------

revoke execute on function private.sheet_peso(numeric), private.sheet_signed(numeric), private.sheet_qty(numeric, text),
  private.sheet_paid(text, text, text), private.sheet_result(numeric), private.sheet_counted_later(date, timestamptz),
  private.sheet_flags(public.attendance), private.sheet_profit(text, date, date), private.sheet_drawer(text, date, date)
  from public, anon, authenticated, service_role;
