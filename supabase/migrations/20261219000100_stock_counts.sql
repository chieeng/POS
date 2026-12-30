-- Physical count (SRS INV-07; the owner's decisions of Dec 7, 2026), behind the "Physical count"
-- switch. Additive only: two tables, one request type and its function.
--
--   The Owner or Special Sales types what is on the shelf; online only, whole units (products sold
--   by kg or L are corrected with an adjustment). The count is blind: the app never shows the
--   expected stock to the person counting, and the differences are kept in stock_count_items,
--   which only the Owner reads. The request itself says only how many products were counted.
--
--   expected    the stock on record when that product was counted: today's stock less what moved
--               since ("age" seconds ago, at most 12 hours), so sales made while the count goes
--               on are not differences.
--   difference  counted - expected. Approving applies the differences (never the counted number),
--               each as a 'count' stock movement, in one transaction; one that would leave stock
--               below zero stops the whole approval (INV-01).
--   A product in a count still waiting can't be counted again: both would be applied.

create table public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  branch_id text not null references public.branches (id),
  counted_by uuid not null references public.profiles (id),
  counted_by_name text not null,
  device_tag text check (device_tag ~ '^[A-Z0-9]{4}$'),
  created_at timestamptz not null default now()
);

create table public.stock_count_items (
  count_id uuid not null references public.stock_counts (id) on delete cascade,
  product_id uuid not null references public.products (id),
  branch_id text not null references public.branches (id),
  product_name text not null,
  unit text not null,
  expected numeric not null,
  counted integer not null check (counted between 0 and 100000),
  difference numeric generated always as (counted - expected) stored,
  primary key (count_id, product_id)
);
create index stock_count_items_product on public.stock_count_items (product_id);

alter table public.stock_counts enable row level security;
alter table public.stock_count_items enable row level security;
create policy stock_counts_select_owner on public.stock_counts
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));
create policy stock_count_items_select_owner on public.stock_count_items
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));
revoke all on public.stock_counts, public.stock_count_items from public, anon, authenticated, service_role;
grant select on public.stock_counts, public.stock_count_items to authenticated;

alter table public.approval_requests
  drop constraint approval_requests_type_check,
  add constraint approval_requests_type_check
    check (type in ('product_edit', 'stock_adjustment', 'stock_in_correction', 'sale_void',
      'sale_return', 'attendance_fix', 'stock_count')),
  drop constraint approval_requests_target_type_check,
  add constraint approval_requests_target_type_check
    check (target_type in ('product', 'stock_receipt', 'sale', 'attendance', 'stock_count'));

create function private.submit_stock_count(p_lines jsonb, p_note text default null, p_device_tag text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_tag text := private.valid_device_tag(p_device_tag);
  v_note text := coalesce(private.catalog_text(p_note, 200, false), 'Physical count');
  v_line record;
  v_product public.products;
  v_count uuid;
  v_row public.approval_requests;
begin
  if v_uid is null or not private.can_add_catalog() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if not private.feature_on(v_branch, 'physicalCount') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 300
    or (select count(distinct l ->> 'productId') from jsonb_array_elements(p_lines) l) <> jsonb_array_length(p_lines) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  insert into public.stock_counts (branch_id, counted_by, counted_by_name, device_tag)
  select v_branch, v_uid, pr.display_name, v_tag from public.profiles pr where pr.id = v_uid
  returning id into v_count;

  -- Locked in one order, so two counts (or a count and a sale) never wait on each other.
  for v_line in
    select (l ->> 'productId')::uuid as product_id, (l ->> 'counted')::numeric as counted,
      coalesce((l ->> 'age')::integer, 0) as age
    from jsonb_array_elements(p_lines) l order by 1
  loop
    if v_line.counted is null or v_line.counted not between 0 and 100000
      or v_line.counted <> trunc(v_line.counted) or v_line.age < 0 then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    if v_line.age > 43200 then
      raise exception 'count_too_old' using errcode = '22023';
    end if;
    select * into v_product from public.products p
    where p.id = v_line.product_id and p.branch_id = v_branch for update;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if not v_product.active then
      raise exception 'product_inactive' using errcode = '22023';
    end if;
    if v_product.sold_by_measure then
      raise exception 'count_whole_units' using errcode = '22023';
    end if;
    if exists (select 1 from public.stock_count_items i
      join public.approval_requests r on r.target_id = i.count_id
      where i.product_id = v_product.id and r.type = 'stock_count' and r.status = 'pending') then
      raise exception 'count_pending' using errcode = '23505',
        detail = jsonb_build_object('product', v_product.name)::text;
    end if;
    insert into public.stock_count_items (count_id, product_id, branch_id, product_name, unit, expected, counted)
    values (v_count, v_product.id, v_branch, v_product.name, v_product.unit,
      v_product.stock_qty - coalesce((select sum(m.qty_change) from public.stock_movements m
        where m.product_id = v_product.id and m.created_at > now() - make_interval(secs => v_line.age)), 0),
      v_line.counted);
  end loop;

  insert into public.approval_requests (branch_id, type, target_type, target_id, before, after, reason, requested_by)
  values (v_branch, 'stock_count', 'stock_count', v_count, '{}',
    jsonb_build_object('products', jsonb_array_length(p_lines)), v_note, v_uid)
  returning * into v_row;
  perform private.log_approval('approval.request', v_row, p_device_tag);
  return v_row.id;
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = '22023';
end;
$$;

-- Applies an approved count: the differences, all or none. Called by decide_approval only.
create function private.apply_stock_count(p_count uuid, p_reason text, p_device_tag text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_tag text := private.valid_device_tag(p_device_tag);
  v_name text;
  v_item record;
  v_product public.products;
  v_cost numeric(14, 4);
  v_changes jsonb := '[]';
begin
  select pr.display_name into v_name from public.profiles pr where pr.id = v_uid;
  for v_item in
    select i.* from public.stock_count_items i
    where i.count_id = p_count and i.difference <> 0 order by i.product_id
  loop
    select * into v_product from public.products p where p.id = v_item.product_id for update;
    if v_item.difference < 0 then
      perform private.require_stock(v_product, v_item.difference);
    end if;
    select c.cost_price into v_cost from public.product_costs c where c.product_id = v_product.id;
    update public.products p set stock_qty = p.stock_qty + v_item.difference where p.id = v_product.id;
    insert into public.stock_movements
      (branch_id, product_id, type, qty_change, stock_after, unit_cost, ref_type, ref_id, user_id, user_name, device_tag)
    values (v_branch, v_product.id, 'count', v_item.difference, v_product.stock_qty + v_item.difference, v_cost,
      'count', p_count::text, v_uid, v_name, v_tag);
    v_changes := v_changes || jsonb_build_object('name', v_product.name, 'unit', v_product.unit,
      'qty', v_item.difference, 'stock_after', v_product.stock_qty + v_item.difference);
  end loop;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  select v_branch, 'stock.count', v_uid, v_tag, 'stock_count', p_count::text,
    jsonb_build_object('products', (select count(*) from public.stock_count_items i where i.count_id = p_count),
      'changed', jsonb_array_length(v_changes), 'items', v_changes, 'by', c.counted_by_name), p_reason
  from public.stock_counts c where c.id = p_count;
end;
$$;

-- The request types added after go-live (each part replaces this with its own added).
create function private.apply_added_request(p_request public.approval_requests, p_refund_reference text, p_device_tag text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_request.type = 'stock_count' then
    perform private.apply_stock_count(p_request.target_id, p_request.reason, p_device_tag);
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end;
$$;

-- The same decision as before; a type it doesn't know goes to apply_added_request.
create or replace function private.decide_approval(
  p_id uuid,
  p_approve boolean,
  p_note text default null,
  p_device_tag text default null,
  p_refund_reference text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := private.catalog_text(p_note, 200, false);
  v_row public.approval_requests;
  v_current jsonb;
  v_key text;
  v_sale public.sales;
begin
  if v_uid is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.approval_requests r
  where r.id = p_id and r.branch_id = private.current_branch()
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'request_closed' using errcode = '22023';
  end if;

  if p_approve then
    if v_row.type = 'product_edit' then
      -- Outdated: the product changed since the request. Only rejecting is possible then.
      select to_jsonb(p) into v_current from public.products p
      where p.id = v_row.target_id
      for update;
      for v_key in select jsonb_object_keys(v_row.before) loop
        if (v_current -> v_key) is distinct from (v_row.before -> v_key) then
          raise exception 'request_outdated' using errcode = '22023';
        end if;
      end loop;
      perform private.apply_product_change(
        v_row.target_id, v_row.after, 'approval', p_device_tag, v_row.reason, false
      );
    elsif v_row.type = 'stock_adjustment' then
      perform private.apply_stock_adjustment(
        v_row.target_id, v_row.after ->> 'type', (v_row.after ->> 'qty')::numeric, v_row.reason,
        p_device_tag, v_row.id, false
      );
    elsif v_row.type = 'stock_in_correction' then
      -- Outdated: the stock-in was corrected since the request.
      if exists (select 1 from public.stock_receipts r where r.corrects_receipt_id = v_row.target_id) then
        raise exception 'request_outdated' using errcode = '22023';
      end if;
      perform private.apply_stock_in_correction(
        v_row.target_id, (v_row.after ->> 'supplier_id')::uuid, v_row.after ->> 'reference',
        v_row.after -> 'lines', (v_row.after ->> 'delete')::boolean, v_row.reason,
        p_device_tag, false, v_row.id
      );
    elsif v_row.type = 'sale_void' then
      -- Outdated: the sale was voided or corrected since, or its drawer is no longer open.
      select * into v_sale from public.sales s where s.id = v_row.target_id;
      begin
        perform private.check_voidable(v_sale);
      exception
        when sqlstate '22023' then
          raise exception 'request_outdated' using errcode = '22023';
      end;
      perform private.apply_void(v_row.target_id, v_row.reason, p_refund_reference, p_device_tag, v_row.id);
    elsif v_row.type = 'sale_return' then
      -- Outdated: the sale was voided, or something else was returned from it, since.
      select * into v_sale from public.sales s where s.id = v_row.target_id for update;
      if v_sale.status <> 'completed'
        or private.returned_lines(v_sale.id) is distinct from (v_row.before -> 'returned') then
        raise exception 'request_outdated' using errcode = '22023';
      end if;
      perform private.apply_return(
        v_row.target_id, v_row.after -> 'request', v_row.after ->> 'method', p_refund_reference,
        (v_row.after ->> 'defective')::boolean, v_row.reason, p_device_tag, v_row.id
      );
    elsif v_row.type = 'attendance_fix' then
      -- Outdated: the day changed since the request (clocked, fixed or marked).
      if private.day_now(v_row.requested_by, (v_row.after ->> 'workDate')::date)
        is distinct from (v_row.before -> 'day') then
        raise exception 'request_outdated' using errcode = '22023';
      end if;
      perform private.apply_attendance_fix(
        v_row.requested_by, (v_row.after ->> 'workDate')::date, (v_row.after ->> 'in')::time,
        (v_row.after ->> 'out')::time, v_row.reason, p_device_tag, v_row.id
      );
    else
      perform private.apply_added_request(v_row, p_refund_reference, p_device_tag);
    end if;
  end if;

  update public.approval_requests r
  set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_uid, decided_at = now(), owner_note = v_note
  where r.id = p_id
  returning * into v_row;
  perform private.log_approval(
    case when p_approve then 'approval.approve' else 'approval.reject' end, v_row, p_device_tag
  );
end;
$$;

-- The audit line of a request, with the new target.
create or replace function private.log_approval(
  p_action text,
  p_request public.approval_requests,
  p_device_tag text
)
returns void
language sql
set search_path = ''
as $$
  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  select p_request.branch_id, p_action, (select auth.uid()),
    private.valid_device_tag(p_device_tag), 'approval', p_request.id::text,
    jsonb_build_object(
      'type', p_request.type,
      'label', case p_request.target_type
        when 'product' then (select pr.name from public.products pr where pr.id = p_request.target_id)
        when 'sale' then coalesce(
          (select 'sale ' || s.receipt_no from public.sales s where s.id = p_request.target_id),
          'sale'
        )
        when 'attendance' then coalesce(p_request.after ->> 'label', 'attendance')
        when 'stock_count' then 'a count of ' || (p_request.after ->> 'products')
          || case p_request.after ->> 'products' when '1' then ' product' else ' products' end
        else coalesce(
          (select 'stock-in ' || coalesce(r.reference, 'without reference') from public.stock_receipts r where r.id = p_request.target_id),
          'stock-in'
        )
      end,
      'requested_by', p_request.requested_by,
      'changes', p_request.after,
      'before', p_request.before,
      'names', private.names_of(array[
        (p_request.before ->> 'supplier_id')::uuid, (p_request.after ->> 'supplier_id')::uuid,
        (p_request.before ->> 'category_id')::uuid, (p_request.after ->> 'category_id')::uuid
      ])
    )
    || case p_request.target_type
      when 'product' then jsonb_build_object(
        'unit', (select pr.unit from public.products pr where pr.id = p_request.target_id)
      )
      when 'sale' then '{}'::jsonb
      when 'attendance' then '{}'::jsonb
      when 'stock_count' then '{}'::jsonb
      else jsonb_build_object('products', (
        select coalesce(jsonb_object_agg(l ->> 'product_id', jsonb_build_object('name', l -> 'name', 'unit', l -> 'unit')), '{}')
        from jsonb_array_elements(private.receipt_lines_named(p_request.target_id)) l
      ))
    end,
    case when p_action = 'approval.request' then p_request.reason else p_request.owner_note end;
$$;

create function public.submit_stock_count(p_lines jsonb, p_note text default null, p_device_tag text default null)
returns uuid
language sql
security invoker
set search_path = ''
as $$ select private.submit_stock_count(p_lines, p_note, p_device_tag); $$;

revoke execute on function private.apply_stock_count(uuid, text, text) from public, anon, authenticated;
revoke execute on function private.apply_added_request(public.approval_requests, text, text) from public, anon, authenticated;
revoke execute on function private.submit_stock_count(jsonb, text, text) from public, anon;
grant execute on function private.submit_stock_count(jsonb, text, text) to authenticated;
revoke execute on function public.submit_stock_count(jsonb, text, text) from public, anon;
grant execute on function public.submit_stock_count(jsonb, text, text) to authenticated;
