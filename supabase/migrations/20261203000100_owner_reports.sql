-- Reports (SRS REP-01 to REP-06), behind the "Reports" switch (the owner's decision of Dec 3,
-- 2026: in the release, switch OFF). Read-only, the Owner (2-step) only. Additive: two new
-- functions, nothing else changes.
--
--   owner_report(from, to)  one range of Manila days (at most 366), as one JSON object:
--     totals    count, sales (what customers paid, completed sales), discounts (deals and
--               presets), refunds (returns made in the range), net (sales - refunds)
--     profit    goods (line totals after discounts), cost (qty x the cost kept on each line),
--               returnedRefunds, returnedCost (items back to stock), gross (goods - cost -
--               returnedRefunds + returnedCost), linesWithoutCost
--     byDay     [{day, count, sales}]
--     byMethod  [{method, count, amount}]   what was received by cash, GCash and Maya
--     byPerson  [{name, count, sales}]
--     items     [{productId, name, unit, qty, amount, cost}]   every product sold in the range
--   owner_stock_value()  REP-05, now: stock on hand at average cost and at the selling price.
--
-- A sale counts on the Manila day it was made (created_at, the device's time). Voided sales
-- don't count. Amounts include VAT (prices are VAT-inclusive, POS-07). Week and month views and
-- the CSV (REP-02, REP-06) are made from byDay on the device.

create function private.owner_report(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.current_branch();
  v_start timestamptz;
  v_end timestamptz;
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if not private.feature_on(v_branch, 'reports') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 365 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Manila';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Manila';

  return (
    with sold as (
      select s.* from public.sales s
      where s.branch_id = v_branch and s.status = 'completed'
        and s.created_at >= v_start and s.created_at < v_end
    ),
    lines as (
      select i.* from sold join public.sale_items i on i.sale_id = sold.id
    ),
    back as (
      select r.* from public.returns r
      where r.branch_id = v_branch and r.created_at >= v_start and r.created_at < v_end
    ),
    back_items as (
      select (x ->> 'refund')::numeric as refund, (x ->> 'qty')::numeric as qty,
        (x ->> 'unitCost')::numeric as unit_cost, x ->> 'condition' as condition
      from back, jsonb_array_elements(back.items) x
    )
    select jsonb_build_object(
      'from', p_from, 'to', p_to,
      'totals', jsonb_build_object(
        'count', (select count(*) from sold),
        'sales', (select coalesce(sum(total), 0) from sold),
        'discounts', (select coalesce(sum(discount_total), 0) from sold),
        'refunds', (select coalesce(sum(refund_amount), 0) from back),
        'net', (select coalesce(sum(total), 0) from sold) - (select coalesce(sum(refund_amount), 0) from back)
      ),
      'profit', jsonb_build_object(
        'goods', (select coalesce(sum(line_total), 0) from lines),
        'cost', (select coalesce(round(sum(qty * unit_cost), 2), 0) from lines where unit_cost is not null),
        'linesWithoutCost', (select count(*) from lines where unit_cost is null),
        'returnedRefunds', (select coalesce(sum(refund), 0) from back_items),
        'returnedCost', (select coalesce(round(sum(qty * unit_cost), 2), 0) from back_items
          where condition = 'stock' and unit_cost is not null),
        'gross', (select coalesce(sum(line_total), 0) from lines)
          - (select coalesce(round(sum(qty * unit_cost), 2), 0) from lines where unit_cost is not null)
          - (select coalesce(sum(refund), 0) from back_items)
          + (select coalesce(round(sum(qty * unit_cost), 2), 0) from back_items
              where condition = 'stock' and unit_cost is not null)
      ),
      'byDay', coalesce((
        select jsonb_agg(d order by d.day)
        from (
          select (created_at at time zone 'Asia/Manila')::date as day, count(*) as count, sum(total) as sales
          from sold group by 1
        ) d
      ), '[]'::jsonb),
      'byMethod', coalesce((
        select jsonb_agg(m order by m.method)
        from (
          select p.method, count(distinct p.sale_id) as count, sum(p.amount) as amount
          from sold join public.sale_payments p on p.sale_id = sold.id
          group by p.method
        ) m
      ), '[]'::jsonb),
      'byPerson', coalesce((
        select jsonb_agg(x order by x.sales desc, x.name)
        from (
          select min(salesperson_name) as name, count(*) as count, sum(total) as sales
          from sold group by salesperson_id
        ) x
      ), '[]'::jsonb),
      'items', coalesce((
        select jsonb_agg(it order by it.amount desc, it.name)
        from (
          select product_id as "productId", min(name) as name, min(unit) as unit, sum(qty) as qty,
            sum(line_total) as amount,
            case when bool_and(unit_cost is not null) then round(sum(qty * unit_cost), 2) end as cost
          from lines group by product_id
        ) it
      ), '[]'::jsonb)
    )
  );
end;
$$;

create function private.owner_stock_value()
returns jsonb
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
  if not private.feature_on(v_branch, 'reports') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
  return (
    select jsonb_build_object(
      'products', count(*),
      'atCost', coalesce(round(sum(p.stock_qty * c.cost_price) filter (where c.cost_price is not null), 2), 0),
      'atPrice', coalesce(round(sum(p.stock_qty * p.sell_price), 2), 0),
      'withoutCost', count(*) filter (where c.cost_price is null)
    )
    from public.products p
    left join public.product_costs c on c.product_id = p.id
    where p.branch_id = v_branch and p.active and p.stock_qty > 0
  );
end;
$$;

create function public.owner_report(p_from date, p_to date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select private.owner_report(p_from, p_to); $$;

create function public.owner_stock_value()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select private.owner_stock_value(); $$;

revoke execute on function private.owner_report(date, date), private.owner_stock_value() from public, anon;
grant execute on function private.owner_report(date, date), private.owner_stock_value() to authenticated;
revoke execute on function public.owner_report(date, date), public.owner_stock_value() from public, anon;
grant execute on function public.owner_report(date, date), public.owner_stock_value() to authenticated;
