-- Reports: names and units as they are now (SRS REP-02, REP-04).
-- owner_report took the first of the names kept on the sales (min(...)), so a renamed product, a
-- product whose unit changed or a renamed staff member could show the old one. They now come from
-- the product and the profile (sales always point to both); the slips stay as sold. Only
-- "byPerson" and "items" change: the rest of the function is as in 20261203000100. No data
-- changes; the grants stay.

create or replace function private.owner_report(p_from date, p_to date)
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
          select u.display_name as name, count(*) as count, sum(sold.total) as sales
          from sold join public.profiles u on u.id = sold.salesperson_id
          group by sold.salesperson_id, u.display_name
        ) x
      ), '[]'::jsonb),
      'items', coalesce((
        select jsonb_agg(it order by it.amount desc, it.name)
        from (
          select l.product_id as "productId", p.name, p.unit, sum(l.qty) as qty,
            sum(l.line_total) as amount,
            case when bool_and(l.unit_cost is not null) then round(sum(l.qty * l.unit_cost), 2) end as cost
          from lines l join public.products p on p.id = l.product_id
          group by l.product_id, p.name, p.unit
        ) it
      ), '[]'::jsonb)
    )
  );
end;
$$;
