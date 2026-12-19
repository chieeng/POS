-- A return request no longer holds cost prices (NFR-04; the review of Dec 19, 2026, A7).
-- plan_return gives each line its cost, for the return the Owner's reports read. The request
-- kept a copy, and staff may read their own requests.
--
-- Dated before the payroll migrations (20261207...) on purpose: this goes out with v1.4.0, and
-- the deploy refuses a migration older than one already applied.

create function private.without_cost(p_items jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.item - 'unitCost' order by x.n), '[]')
  from jsonb_array_elements(p_items) with ordinality as x(item, n);
$$;
revoke execute on function private.without_cost(jsonb) from public, anon, authenticated;

create or replace function private.request_sale_return(
  p_sale_id uuid,
  p_items jsonb,
  p_refund_method text,
  p_reason text,
  p_defective boolean default false,
  p_device_tag text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sale public.sales;
  v_plan jsonb;
  v_row public.approval_requests;
begin
  if v_uid is null or not private.has_access() or private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select * into v_sale from public.sales s
  where s.id = p_sale_id and s.branch_id = private.current_branch() and s.salesperson_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_plan := private.plan_return(v_sale, p_items, p_refund_method, p_defective);

  begin
    insert into public.approval_requests
      (branch_id, type, target_type, target_id, before, after, reason, requested_by)
    values (
      v_sale.branch_id, 'sale_return', 'sale', v_sale.id,
      -- What had been returned when asked: if it changes, the request is outdated.
      jsonb_build_object('returned', private.returned_lines(v_sale.id)),
      jsonb_build_object(
        'receiptNo', v_sale.receipt_no, 'total', v_sale.total, 'madeAt', v_sale.created_at,
        -- Staff read their own requests, so the cost stays out; the Owner's reports take it from
        -- the return itself, worked out again when it is approved.
        'items', private.without_cost(v_plan -> 'items'), 'refund', v_plan -> 'refund',
        'cashRefund', v_plan -> 'cashRefund', 'method', p_refund_method,
        'defective', coalesce(p_defective, false), 'late', v_plan -> 'late',
        'request', p_items
      ),
      private.catalog_text(p_reason, 200, true), v_uid
    )
    returning * into v_row;
  exception
    when unique_violation then
      raise exception 'request_pending' using errcode = '23505';
  end;
  perform private.log_approval('approval.request', v_row, p_device_tag);
  return v_row.id;
end;
$$;

-- The requests already made.
update public.approval_requests r
set after = jsonb_set(r.after, '{items}', private.without_cost(r.after -> 'items'))
where r.type = 'sale_return' and jsonb_typeof(r.after -> 'items') = 'array';
