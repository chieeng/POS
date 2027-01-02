-- The Owner's one Cash drawer screen (SHIFT-04, Ritchie's yes of Dec 30, 2026).
--
--   drawer_sale_list  new: one drawer's sales and returns, newest first, in pages, for the Owner
--   drawer_sales      each flagged sale also has `less`, how far below the store's price it was
--
-- Reads only; no table or saved row changes.

/**
 * {rows: [{kind, id, saleId, at, salesperson, total, status, methods, items, lines}], hasMore}
 *
 *   kind 'sale'    completed, voided or corrected. A corrected sale is listed once, as the
 *                  original, because that is what the report's total counts.
 *   kind 'return'  a return whose cash left this drawer, or a GCash, Maya or utang return of its
 *                  day: the same rule as drawer_sales. `total` is what went back.
 *   items          the first 3 products; `lines` is how many there are.
 *
 * The next page starts after the last row: its `at` (as sent, not rounded) and `id`.
 */
create function private.drawer_sale_list(
  p_session_id uuid, p_before timestamptz default null, p_before_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text;
  v_day date;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_before_id uuid := coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  v_rows jsonb;
  v_count integer;
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select s.branch_id, s.business_date into v_branch, v_day
  from public.drawer_sessions s
  where s.id = p_session_id and s.branch_id = private.current_branch();
  if v_branch is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  with listed as (
    (
      select 'sale' as kind, sa.id, sa.id as sale_id, sa.created_at as at, sa.salesperson_name,
        sa.total, sa.status, null::text as method, null::jsonb as back
      from public.sales sa
      where sa.session_id = p_session_id and sa.correction_of is null
        and (p_before is null or (sa.created_at, sa.id) < (p_before, v_before_id))
      order by sa.created_at desc, sa.id desc
      limit v_limit + 1
    )
    union all
    (
      select 'return', r.id, r.sale_id, r.created_at, sa.salesperson_name,
        r.refund_amount, 'returned', r.refund_method, r.items
      from public.returns r
      join public.sales sa on sa.id = r.sale_id
      where r.branch_id = v_branch
        and (r.session_id = p_session_id
          or (r.session_id is null and (r.created_at at time zone 'Asia/Manila')::date = v_day))
        and (p_before is null or (r.created_at, r.id) < (p_before, v_before_id))
      order by r.created_at desc, r.id desc
      limit v_limit + 1
    )
  ),
  page as (
    select l.*, row_number() over (order by l.at desc, l.id desc) as n
    from listed l
    order by l.at desc, l.id desc
    limit v_limit + 1
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'kind', p.kind, 'id', p.id, 'saleId', p.sale_id, 'at', p.at,
      'salesperson', p.salesperson_name, 'total', p.total, 'status', p.status,
      'methods', case when p.kind = 'return' then jsonb_build_array(p.method) else (
        select coalesce(jsonb_agg(distinct sp.method), '[]'::jsonb)
        from public.sale_payments sp where sp.sale_id = p.sale_id
      ) end,
      'items', things.items, 'lines', things.lines
    ) order by p.n) filter (where p.n <= v_limit), '[]'::jsonb),
    count(*)
  into v_rows, v_count
  from page p
  cross join lateral (
    select
      coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'unit', t.unit, 'qty', t.qty) order by t.n)
        filter (where t.n <= 3), '[]'::jsonb) as items,
      count(*) as lines
    from (
      -- A product on two lines (some in a deal, some not) is one item.
      select e.name, e.unit, sum(e.qty) as qty, row_number() over (order by min(e.line_no)) as n
      from (
        select i.product_id, i.name, i.unit, i.qty, i.line_no::bigint as line_no
        from public.sale_items i
        where p.kind = 'sale' and i.sale_id = p.sale_id
        union all
        select (b.item ->> 'productId')::uuid, b.item ->> 'name', b.item ->> 'unit',
          (b.item ->> 'qty')::numeric, b.line_no
        from jsonb_array_elements(p.back) with ordinality b(item, line_no)
      ) e
      group by e.product_id, e.name, e.unit
    ) t
  ) things;

  return jsonb_build_object('rows', v_rows, 'hasMore', v_count > v_limit);
end;
$$;

create function public.drawer_sale_list(
  p_session_id uuid, p_before timestamptz default null, p_before_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language sql
stable
set search_path = ''
as $$ select private.drawer_sale_list(p_session_id, p_before, p_before_id, p_limit); $$;

revoke execute on function
  private.drawer_sale_list(uuid, timestamptz, uuid, integer),
  public.drawer_sale_list(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function
  private.drawer_sale_list(uuid, timestamptz, uuid, integer),
  public.drawer_sale_list(uuid, timestamptz, uuid, integer) to authenticated;

create or replace function private.drawer_sales(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text;
  v_day date;
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select s.branch_id, s.business_date into v_branch, v_day
  from public.drawer_sessions s
  where s.id = p_session_id and s.branch_id = private.current_branch();
  if v_branch is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return (
    with sold as (
      select sa.* from public.sales sa
      where sa.session_id = p_session_id and sa.status in ('completed', 'corrected')
        and sa.correction_of is null
    ),
    paid as (
      select p.method, p.sale_id, p.amount
      from sold join public.sale_payments p on p.sale_id = sold.id
    ),
    voided as (
      select sa.* from public.sales sa
      where sa.session_id = p_session_id and sa.status = 'voided'
    ),
    fixed as (
      select c.*, sa.receipt_no, sa.salesperson_name
      from public.sale_corrections c
      join public.sales sa on sa.id = c.sale_id
      where c.branch_id = v_branch
        and (c.session_id = p_session_id
          or (c.session_id is null and (c.created_at at time zone 'Asia/Manila')::date = v_day))
    ),
    -- The sales to check: this drawer's, and the corrected copies of the corrections above (POS-09).
    flagged as (
      select * from sold where flags <> '{}'
      union all
      select sa.* from fixed join public.sales sa on sa.id = fixed.new_sale_id where sa.flags <> '{}'
    ),
    utang as (
      select l.*, c.name as customer
      from public.credit_ledger l join public.customers c on c.id = l.customer_id
      where l.branch_id = v_branch and l.type = 'payment'
        and (l.session_id = p_session_id
          or (l.session_id is null and (l.created_at at time zone 'Asia/Manila')::date = v_day))
    ),
    returned as (
      select r.*, sa.receipt_no, sa.salesperson_name
      from public.returns r
      join public.sales sa on sa.id = r.sale_id
      where r.branch_id = v_branch
        and (r.session_id = p_session_id
          or (r.session_id is null and (r.created_at at time zone 'Asia/Manila')::date = v_day))
    )
    select jsonb_build_object(
      'count', (select count(*) from sold),
      'total', (select coalesce(sum(total), 0) from sold),
      'discounts', (select coalesce(sum(discount_total), 0) from sold),
      'dealDiscounts', (
        select coalesce(sum(si.discount), 0)
        from sold join public.sale_items si on si.sale_id = sold.id
        where si.deal_id is not null
      ),
      'presetDiscounts', (
        select coalesce(sum(si.discount), 0)
        from sold join public.sale_items si on si.sale_id = sold.id
        where si.discount_id is not null
      ),
      'cashRefunds', (
        select coalesce(sum(r.cash_refund), 0) from public.returns r where r.session_id = p_session_id
      ),
      'methods', coalesce((
        select jsonb_agg(m order by m.method)
        from (
          select method, count(distinct sale_id) as count, sum(amount) as amount
          from paid group by method
        ) m
      ), '[]'::jsonb),
      'salespeople', coalesce((
        select jsonb_agg(x order by x.total desc, x.name)
        from (
          select salesperson_name as name, count(*) as count, sum(total) as total,
            sum(discount_total) as discounts
          from sold group by salesperson_id, salesperson_name
        ) x
      ), '[]'::jsonb),
      'flaggedCount', (select count(*) from flagged),
      'flagged', coalesce((
        select jsonb_agg(f order by f."madeAt")
        from (
          select id, receipt_no as "receiptNo", salesperson_name as salesperson,
            created_at as "madeAt", synced_at as "syncedAt", total, flags,
            made_offline as "madeOffline",
            -- How far its prices were below the store's; below zero when they were above.
            case when 'price_changed' = any (flags) then (
              select sum(round(i.qty * (i.list_price - i.unit_price), 2))
              from public.sale_items i
              where i.sale_id = flagged.id and i.list_price is not null
            ) end as less
          from flagged
          order by created_at
          limit 200
        ) f
      ), '[]'::jsonb),
      'voids', coalesce((
        select jsonb_agg(v order by v.at)
        from (
          select vo.id, vo.receipt_no as "receiptNo", vo.salesperson_name as salesperson,
            vo.total, vo.voided_at as at, vo.voided_by_name as by, vo.void_reason as reason,
            vo.void_refund_reference as "refundReference",
            (select coalesce(sum(p.amount) filter (where p.method = 'cash'), 0)
             from public.sale_payments p where p.sale_id = vo.id) as cash,
            (select coalesce(sum(p.amount) filter (where p.method in ('gcash', 'maya')), 0)
             from public.sale_payments p where p.sale_id = vo.id) as ewallet,
            (select coalesce(sum(p.amount) filter (where p.method = 'credit'), 0)
             from public.sale_payments p where p.sale_id = vo.id) as credit, vo.customer_name as customer
          from voided vo
          order by vo.voided_at
          limit 200
        ) v
      ), '[]'::jsonb),
      'cashCorrections', (
        select coalesce(sum(c.cash_change), 0) from public.sale_corrections c
        where c.session_id = p_session_id
      ),
      'corrections', coalesce((
        select jsonb_agg(case when x.credit = 0 and x."customerBefore" is null and x."customerAfter" is null
          then to_jsonb(x) - 'credit' - 'customerBefore' - 'customerAfter' else to_jsonb(x) end order by x.at)
        from (
          select f.new_sale_id as id, f.receipt_no as "receiptNo", f.salesperson_name as salesperson,
            f.created_at as at, f.created_by_name as by, f.reason, f.total_before as "totalBefore",
            f.total_after as "totalAfter", f.cash_change as cash, f.ewallet_changes as ewallet, f.items,
            f.credit_change as credit, f.customer_before as "customerBefore", f.customer_after as "customerAfter"
          from fixed f
          order by f.created_at
          limit 200
        ) x
      ), '[]'::jsonb),
      'returns', coalesce((
        select jsonb_agg(x order by x.at)
        from (
          select re.id, re.receipt_no as "receiptNo", re.salesperson_name as salesperson,
            re.created_at as at, re.created_by_name as by, re.reason, re.refund_amount as refund,
            re.refund_method as method, re.cash_refund as "cashRefund",
            re.refund_reference as "refundReference", re.defective, re.items
          from returned re
          order by re.created_at
          limit 200
        ) x
      ), '[]'::jsonb)
    ) || case when not exists (select 1 from utang) then '{}'::jsonb else jsonb_build_object(
      'utangPaid', jsonb_build_object(
        'cash', (select coalesce(sum(u.cash_amount), 0) from utang u),
        'methods', coalesce((
          select jsonb_agg(m order by m.method)
          from (
            select method, count(*) as count, sum(-amount) as amount from utang
            where method <> 'cash' group by method
          ) m
        ), '[]'::jsonb),
        'list', coalesce((
          select jsonb_agg(x order by x.at)
          from (
            select u.id, u.created_at as at, u.customer, u.method,
              coalesce(u.cash_amount, -u.amount) as amount, u.reference, u.user_name as by
            from utang u order by u.seq limit 200
          ) x
        ), '[]'::jsonb)
      )
    ) end
  );
end;
$$;
