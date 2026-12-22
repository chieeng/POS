-- Build step 15: sale corrections (SRS POS-11, POS-12, APPR-01, SHIFT-03, SHIFT-04; the owner's
-- decisions of Dec 7, 2026), behind the "Sale corrections" switch, OFF by default.
--
--   A sale entered wrong is corrected by a NEW sale linked to it (sales.correction_of). The
--   original is never edited or deleted: it is marked "corrected" and keeps counting in its own
--   drawer, so a counted drawer and its report never change. The new sale counts in no drawer;
--   what differs is a sale_corrections row: its cash goes into (or out of) TODAY's open drawer.
--   Sales reports by day use the new sale, on the day the original was made.
--   Original lines keep their price; added products take today's price; a discount must be a
--   preset or a deal that adds up now, unless its line is unchanged.
--   Money: either the customer really paid another way ("paid": the whole sale by one method),
--   or the first payment stands and only the difference is collected or given back.
--   Within the return window; one correction per sale; none after a return.
--   Staff ask for their own sale, the Owner approves or corrects directly; audit 'sale.correct'.

-- ---- Tables ---------------------------------------------------------------------------------
alter table public.sales
  add column correction_of uuid references public.sales (id),
  drop constraint sales_receipt_no_check,
  -- The corrected sale keeps the receipt number, with -C after it.
  add constraint sales_receipt_no_check check (
    receipt_no ~ '^[A-Z0-9]{2,6}-[0-9]{8}-[A-Z0-9]{4}-[0-9]{1,6}$'
    or (correction_of is not null and receipt_no ~ '^[A-Z0-9]{2,6}-[0-9]{8}-[A-Z0-9]{4}-[0-9]{1,6}-C$')
  );
create unique index sales_correction_of_idx on public.sales (correction_of) where correction_of is not null;

create table public.sale_corrections (
  id uuid primary key default gen_random_uuid(),
  branch_id text not null references public.branches (id),
  sale_id uuid not null unique references public.sales (id),
  new_sale_id uuid not null unique references public.sales (id),
  -- Today's drawer when cash moved; null when none did.
  session_id uuid references public.drawer_sessions (id),
  total_before numeric(12, 2) not null,
  total_after numeric(12, 2) not null,
  -- Into the drawer (+) or out of it (-).
  cash_change numeric(12, 2) not null,
  -- [{method, amount (+ received, - given back), reference}]
  ewallet_changes jsonb not null default '[]' check (jsonb_typeof(ewallet_changes) = 'array'),
  -- What changed, for the report: [{name, unit, from, to}]
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  reason text not null check (char_length(reason) between 1 and 200),
  approval_id uuid references public.approval_requests (id),
  created_by uuid not null references public.profiles (id),
  created_by_name text not null,
  device_tag text check (device_tag ~ '^[A-Z0-9]{4}$'),
  created_at timestamptz not null default now(),
  check ((cash_change <> 0) = (session_id is not null))
);
create index sale_corrections_session_idx on public.sale_corrections (session_id) where session_id is not null;
create index sale_corrections_branch_idx on public.sale_corrections (branch_id, created_at desc);

revoke all on table public.sale_corrections from public, anon, authenticated, service_role;
grant select on table public.sale_corrections to authenticated;
alter table public.sale_corrections enable row level security;
create policy sale_corrections_select_owner on public.sale_corrections
  for select to authenticated
  using ((select private.is_owner()) and branch_id = (select private.current_branch()));

alter table public.approval_requests
  drop constraint approval_requests_type_check,
  add constraint approval_requests_type_check
    check (type in ('product_edit', 'stock_adjustment', 'stock_in_correction', 'sale_void',
      'sale_return', 'attendance_fix', 'stock_count', 'sale_correction'));
alter table public.stock_movements
  drop constraint stock_movements_type_check,
  add constraint stock_movements_type_check check (type in (
    'stock_in', 'stock_in_reversal', 'adjustment', 'sale', 'void', 'return', 'count', 'correction'));

-- ---- Can this sale be corrected now? --------------------------------------------------------
create function private.check_correctable(p_sale public.sales)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_sale.status <> 'completed' then
    raise exception 'sale_not_completed' using errcode = '22023';
  end if;
  if p_sale.correction_of is not null then
    raise exception 'sale_corrected' using errcode = '22023';
  end if;
  if exists (select 1 from public.returns r where r.sale_id = p_sale.id) then
    raise exception 'sale_has_returns' using errcode = '22023';
  end if;
  if p_sale.session_id is null then
    raise exception 'drawer_waiting' using errcode = '22023';
  end if;
end;
$$;

create function private.correction_late(p_sale public.sales)
returns boolean
language sql
stable
set search_path = ''
as $$
  select private.manila_today() - (p_sale.created_at at time zone 'Asia/Manila')::date
    > (select b.return_window_days from public.branches b where b.id = p_sale.branch_id);
$$;

-- A GCash/Maya reference as the customer's app shows it, without spaces, in capitals.
create function private.correction_reference(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ref text := upper(regexp_replace(coalesce(p_value, ''), '\s', '', 'g'));
begin
  if v_ref !~ '^[A-Z0-9-]{4,40}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return v_ref;
end;
$$;

-- The sale's lines and payments as a request shows them (no costs: staff read their requests).
create function private.sale_shown(p_sale public.sales)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'total', p_sale.total, 'rounding', p_sale.rounding, 'discountTotal', p_sale.discount_total,
    'lines', (
      select jsonb_agg(jsonb_build_object('lineNo', i.line_no, 'name', i.name, 'unit', i.unit,
        'qty', i.qty, 'unitPrice', i.unit_price, 'discount', i.discount,
        'discountName', coalesce(i.deal_name, i.discount_name), 'lineTotal', i.line_total) order by i.line_no)
      from public.sale_items i where i.sale_id = p_sale.id
    ),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('method', p.method, 'amount', p.amount, 'reference', p.reference) order by p.line_no)
      from public.sale_payments p where p.sale_id = p_sale.id
    ), '[]'::jsonb)
  );
$$;

-- ---- Working a correction out -----------------------------------------------------------------
-- p_change: {lines: [{lineNo | productId, qty, discountId?, dealId?, discount?}],
--   paid?: {method, reference?, accountId?}        the whole sale was paid this one way
--   difference?: {method, reference?, accountId?}  else how the difference is paid (cash if left out)
--   total?}                                        what the phone showed; must match
-- Returns the new sale: {lines, payments, subtotal, discountTotal, rounding, total, vatAmount,
--   cashChange, ewallet: [{method, amount, reference}], ewalletBack (to send back, positive)}.
create function private.plan_correction(p_sale public.sales, p_change jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_in jsonb;
  v_old public.sale_items;
  v_product public.products;
  v_discount public.discounts;
  v_deal public.deals;
  v_qty numeric;
  v_price numeric(12, 2);
  v_gross numeric(12, 2);
  v_off numeric(12, 2);
  v_expected numeric;
  v_seen integer[] := '{}';
  v_lines jsonb := '[]';
  v_groups jsonb := '{}';
  v_key text;
  v_subtotal numeric(12, 2) := 0;
  v_discounts numeric(12, 2) := 0;
  v_goods numeric(12, 2);
  v_old_goods numeric(12, 2) := p_sale.subtotal - p_sale.discount_total;
  v_round boolean := (select b.round_cash from public.branches b where b.id = p_sale.branch_id);
  v_pays jsonb;
  v_new_pays jsonb := '[]';
  v_pay jsonb;
  v_how jsonb;
  v_paid boolean;
  v_method text;
  v_ref text;
  v_account public.payment_accounts;
  v_old_cash numeric(12, 2);
  v_cash numeric(12, 2) := 0;
  v_other numeric(12, 2);
  v_part numeric(12, 2);
  v_rounding numeric(4, 2) := 0;
  v_diff numeric(12, 2);
  v_left numeric(12, 2);
  v_take numeric(12, 2);
  v_ewallet jsonb := '[]';
  v_back numeric(12, 2) := 0;
  v_total numeric(12, 2);
begin
  perform private.check_correctable(p_sale);
  if p_change is null or jsonb_typeof(p_change) <> 'object'
    or jsonb_typeof(p_change -> 'lines') is distinct from 'array'
    or jsonb_array_length(p_change -> 'lines') not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_paid := coalesce(jsonb_typeof(p_change -> 'paid') = 'object', false);

  for v_in in select * from jsonb_array_elements(p_change -> 'lines') loop
    if jsonb_typeof(v_in) <> 'object' or jsonb_typeof(v_in -> 'qty') is distinct from 'number'
      or (v_in ? 'lineNo') = (v_in ? 'productId') then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_qty := (v_in ->> 'qty')::numeric;
    if v_qty <= 0 or v_qty > 100000 then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_old := null;
    if v_in ? 'lineNo' then
      select * into v_old from public.sale_items i
      where i.sale_id = p_sale.id and i.line_no = (v_in ->> 'lineNo')::integer;
      if not found or v_old.line_no = any (v_seen) then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_seen := v_seen || v_old.line_no::integer;
      select * into v_product from public.products p where p.id = v_old.product_id;
      v_price := v_old.unit_price;
    else
      select * into v_product from public.products p
      where p.id = (v_in ->> 'productId')::uuid and p.branch_id = p_sale.branch_id;
      if not found then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
      if not v_product.active then
        raise exception 'product_inactive' using errcode = '22023';
      end if;
      v_price := v_product.sell_price;
    end if;
    perform private.require_qty(v_product, v_qty);
    v_gross := round(v_qty * v_price, 2);
    v_off := coalesce((v_in ->> 'discount')::numeric, 0);
    if v_off < 0 or v_off > v_gross or v_off <> coalesce((v_in ->> 'discount')::numeric, 0) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;

    v_discount := null;
    v_deal := null;
    if v_in ->> 'discountId' is not null and v_in ->> 'dealId' is not null then
      raise exception 'invalid_input' using errcode = '22023';
    elsif v_in ->> 'discountId' is not null then
      select * into v_discount from public.discounts d
      where d.id = (v_in ->> 'discountId')::uuid and d.branch_id = p_sale.branch_id;
      if not found or v_off = 0 then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      -- An unchanged line keeps the discount it was given; any other must add up now.
      if (v_old.line_no is null
          or (v_old.qty, v_old.discount_id, v_old.discount) is distinct from (v_qty, v_discount.id, v_off))
        and private.discount_amount(v_discount, v_product, v_qty, v_price) is distinct from v_off then
        raise exception 'discount_changed' using errcode = '22023';
      end if;
    elsif v_in ->> 'dealId' is not null then
      select * into v_deal from public.deals d
      where d.id = (v_in ->> 'dealId')::uuid and d.branch_id = p_sale.branch_id;
      if not found then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_groups := jsonb_set(v_groups, array[v_deal.id::text],
        coalesce(v_groups -> v_deal.id::text, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
          'product_id', v_product.id, 'qty', v_qty, 'price', v_price, 'discount', v_off,
          'line', v_old.line_no)));
    elsif v_off <> 0 then
      -- Staff never type a discount.
      raise exception 'invalid_input' using errcode = '22023';
    end if;

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'lineNo', jsonb_array_length(v_lines) + 1, 'fromLine', v_old.line_no,
      'productId', v_product.id, 'name', coalesce(v_old.name, v_product.name),
      'sku', coalesce(v_old.sku, v_product.sku), 'unit', coalesce(v_old.unit, v_product.unit),
      'qty', v_qty, 'unitPrice', v_price, 'discount', v_off,
      'discountId', v_discount.id, 'dealId', v_deal.id,
      'discountName', coalesce(v_discount.name, v_deal.name), 'lineTotal', v_gross - v_off));
    v_subtotal := v_subtotal + v_gross;
    v_discounts := v_discounts + v_off;
  end loop;

  -- Each deal: as it was on the original, or adding up now.
  for v_key in select jsonb_object_keys(v_groups) loop
    if (
      select jsonb_agg(jsonb_build_array(i.line_no, i.qty, i.discount) order by i.line_no)
      from public.sale_items i where i.sale_id = p_sale.id and i.deal_id = v_key::uuid
    ) is distinct from (
      select jsonb_agg(jsonb_build_array(l -> 'line', l -> 'qty', l -> 'discount') order by (l ->> 'line')::integer)
      from jsonb_array_elements(v_groups -> v_key) l
    ) then
      select * into v_deal from public.deals d where d.id = v_key::uuid;
      v_expected := private.deal_discount(v_deal, v_groups -> v_key);
      if v_expected is distinct from (
        select sum((l ->> 'discount')::numeric) from jsonb_array_elements(v_groups -> v_key) l
      ) then
        raise exception 'deal_changed' using errcode = '22023';
      end if;
    end if;
  end loop;
  v_goods := v_subtotal - v_discounts;

  -- The payments as they were.
  select coalesce(jsonb_agg(jsonb_build_object('method', p.method, 'amount', p.amount,
      'reference', p.reference, 'accountId', p.account_id, 'accountLabel', p.account_label)
      order by p.line_no) filter (where p.method <> 'cash'), '[]'),
    coalesce(sum(p.amount) filter (where p.method = 'cash'), 0),
    coalesce(sum(p.amount) filter (where p.method <> 'cash'), 0)
  into v_pays, v_old_cash, v_other
  from public.sale_payments p where p.sale_id = p_sale.id;

  v_how := case when v_paid then p_change -> 'paid'
    when jsonb_typeof(p_change -> 'difference') = 'object' then p_change -> 'difference'
    else '{"method": "cash"}'::jsonb end;
  v_method := v_how ->> 'method';
  if v_method is null or v_method not in ('cash', 'gcash', 'maya') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_method <> 'cash' and v_how ->> 'accountId' is not null then
    select * into v_account from public.payment_accounts a
    where a.id = (v_how ->> 'accountId')::uuid and a.branch_id = p_sale.branch_id and a.provider = v_method;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
  end if;

  if v_paid then
    -- The customer really paid the whole sale this one way.
    if v_method = 'cash' then
      v_cash := case when v_round then round(v_goods, 0) else v_goods end;
      v_rounding := v_cash - v_goods;
    elsif v_goods > 0 then
      v_ref := private.correction_reference(v_how ->> 'reference');
      v_new_pays := jsonb_build_array(jsonb_build_object('method', v_method, 'amount', v_goods,
        'reference', v_ref, 'accountId', v_account.id, 'accountLabel', v_account.label));
    end if;
  elsif v_goods = v_old_goods then
    v_cash := v_old_cash;
    v_rounding := p_sale.rounding;
    v_new_pays := v_pays;
  elsif v_method = 'cash' then
    -- The difference in cash; GCash and Maya stay as they were.
    v_part := v_goods - v_other;
    if v_part < 0 then
      raise exception 'refund_too_large' using errcode = '22023';
    end if;
    v_cash := case when v_round then round(v_part, 0) else v_part end;
    v_rounding := v_cash - v_part;
    v_new_pays := v_pays;
  else
    -- The difference by GCash or Maya, exact; the cash stays as it was.
    v_cash := v_old_cash;
    v_rounding := p_sale.rounding;
    v_diff := v_goods - v_old_goods;
    if v_diff > 0 then
      v_ref := private.correction_reference(v_how ->> 'reference');
      v_new_pays := v_pays || jsonb_build_array(jsonb_build_object('method', v_method, 'amount', v_diff,
        'reference', v_ref, 'accountId', v_account.id, 'accountLabel', v_account.label));
    else
      v_left := -v_diff;
      v_back := -v_diff;
      for v_pay in select * from jsonb_array_elements(v_pays) loop
        v_take := case when v_pay ->> 'method' = v_method then least(v_left, (v_pay ->> 'amount')::numeric) else 0 end;
        v_left := v_left - v_take;
        if (v_pay ->> 'amount')::numeric - v_take > 0 then
          v_new_pays := v_new_pays || jsonb_build_array(
            jsonb_set(v_pay, '{amount}', to_jsonb((v_pay ->> 'amount')::numeric - v_take)));
        end if;
      end loop;
      if v_left > 0 then
        raise exception 'refund_too_large' using errcode = '22023';
      end if;
    end if;
  end if;
  if v_cash > 0 then
    v_new_pays := jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', v_cash,
      'reference', null, 'accountId', null, 'accountLabel', null)) || v_new_pays;
  end if;
  if jsonb_array_length(v_new_pays) > 4 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_total := v_goods + v_rounding;

  -- POS-13: a new reference that is already on another sale. A corrected sale's copy has the
  -- references that still stand.
  if v_ref is not null and exists (
    select 1 from public.sale_payments p
    join public.sales o on o.id = p.sale_id and o.status <> 'corrected'
    where p.branch_id = p_sale.branch_id and p.method = v_method and p.reference = v_ref
      and (p.sale_id <> p_sale.id or not v_paid)
  ) then
    raise exception 'duplicate_reference' using errcode = 'P0001', detail = v_ref;
  end if;

  -- What each e-wallet changes by.
  select coalesce(jsonb_agg(jsonb_build_object('method', x.method, 'amount', x.amount,
    'reference', case when x.amount > 0 then v_ref end) order by x.method), '[]') into v_ewallet
  from (
    select m.method,
      (select coalesce(sum((n ->> 'amount')::numeric), 0) from jsonb_array_elements(v_new_pays) n
        where n ->> 'method' = m.method)
      - (select coalesce(sum(p.amount), 0) from public.sale_payments p
        where p.sale_id = p_sale.id and p.method = m.method) as amount
    from (values ('gcash'), ('maya')) m(method)
  ) x
  where x.amount <> 0;

  -- Nothing changed: not a correction.
  if (
    select jsonb_agg(jsonb_build_array(l -> 'productId', l -> 'qty', l -> 'unitPrice', l -> 'discount',
      l -> 'discountId', l -> 'dealId') order by l ->> 'productId', l ->> 'fromLine')
    from jsonb_array_elements(v_lines) l
  ) = (
    select jsonb_agg(jsonb_build_array(i.product_id, i.qty, i.unit_price, i.discount,
      i.discount_id, i.deal_id) order by i.product_id::text, i.line_no::text)
    from public.sale_items i where i.sale_id = p_sale.id
  ) and (
    select coalesce(jsonb_agg(jsonb_build_array(n -> 'method', n -> 'amount', n -> 'reference')
      order by n ->> 'method', n ->> 'reference'), '[]')
    from jsonb_array_elements(v_new_pays) n
  ) = (
    select coalesce(jsonb_agg(jsonb_build_array(p.method, p.amount, p.reference) order by p.method, p.reference), '[]')
    from public.sale_payments p where p.sale_id = p_sale.id
  ) then
    raise exception 'correction_same' using errcode = '22023';
  end if;

  if p_change ? 'total' and (p_change ->> 'total')::numeric is distinct from v_total then
    raise exception 'total_changed' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'lines', v_lines, 'payments', v_new_pays, 'subtotal', v_subtotal, 'discountTotal', v_discounts,
    'rounding', v_rounding, 'total', v_total,
    'vatAmount', case when p_sale.vat_rate is not null
      then round(v_goods * p_sale.vat_rate / (100 + p_sale.vat_rate), 2) end,
    'cashChange', v_cash - v_old_cash, 'ewallet', v_ewallet, 'ewalletBack', v_back
  );
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = '22023';
end;
$$;

-- ---- Applying it: the plan exactly as it was seen ----------------------------------------------
create function private.apply_correction(
  p_sale_id uuid, p_plan jsonb, p_reason text, p_refund_reference text, p_device_tag text, p_request_id uuid
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := (select pr.display_name from public.profiles pr where pr.id = v_uid);
  v_tag text := private.valid_device_tag(p_device_tag);
  v_reason text := private.catalog_text(p_reason, 200, true);
  v_sale public.sales;
  v_id uuid := gen_random_uuid();
  v_cash numeric(12, 2) := (p_plan ->> 'cashChange')::numeric;
  v_ewallet jsonb := p_plan -> 'ewallet';
  v_ref text;
  v_session uuid;
  v_move record;
  v_stock numeric;
  v_low boolean := false;
  v_items jsonb;
begin
  select * into v_sale from public.sales s
  where s.id = p_sale_id and s.branch_id = private.current_branch()
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform private.check_correctable(v_sale);

  if (p_plan ->> 'ewalletBack')::numeric > 0 then
    if nullif(trim(coalesce(p_refund_reference, '')), '') is null then
      raise exception 'refund_reference_required' using errcode = '22023';
    end if;
    v_ref := private.correction_reference(p_refund_reference);
    select jsonb_agg(case when (e ->> 'amount')::numeric < 0
      then jsonb_set(e, '{reference}', to_jsonb(v_ref)) else e end)
    into v_ewallet from jsonb_array_elements(v_ewallet) e;
  end if;
  if v_cash <> 0 then
    select d.id into v_session from public.drawer_sessions d
    where d.branch_id = v_sale.branch_id and d.status = 'open' and d.business_date = private.manila_today()
    for update;
    if v_session is null then
      raise exception 'drawer_not_open' using errcode = 'P0001';
    end if;
  end if;
  -- POS-13 again: a new reference may have been used while the request waited.
  if exists (
    select 1 from jsonb_array_elements(p_plan -> 'payments') n
    join public.sale_payments p on p.branch_id = v_sale.branch_id and p.method = n ->> 'method'
      and p.reference = n ->> 'reference' and p.sale_id <> v_sale.id
    join public.sales other on other.id = p.sale_id and other.status <> 'corrected'
    where not exists (
      select 1 from public.sale_payments o
      where o.sale_id = v_sale.id and o.method = n ->> 'method' and o.reference = n ->> 'reference'
    )
  ) then
    raise exception 'duplicate_reference' using errcode = 'P0001';
  end if;

  insert into public.sales (
    id, branch_id, receipt_no, session_id, salesperson_id, salesperson_name, device_tag, subtotal,
    discount_total, rounding, total, vat_rate, vat_amount, made_offline, created_at, correction_of
  ) values (
    v_id, v_sale.branch_id, v_sale.receipt_no || '-C', v_sale.session_id, v_sale.salesperson_id,
    v_sale.salesperson_name, v_sale.device_tag, (p_plan ->> 'subtotal')::numeric,
    (p_plan ->> 'discountTotal')::numeric, (p_plan ->> 'rounding')::numeric, (p_plan ->> 'total')::numeric,
    v_sale.vat_rate, (p_plan ->> 'vatAmount')::numeric, v_sale.made_offline, v_sale.created_at, v_sale.id
  );
  insert into public.sale_items (
    sale_id, line_no, product_id, name, sku, unit, qty, unit_price, unit_cost, discount,
    discount_id, discount_name, deal_id, deal_name, line_total
  )
  select v_id, (l ->> 'lineNo')::smallint, (l ->> 'productId')::uuid, l ->> 'name', l ->> 'sku', l ->> 'unit',
    (l ->> 'qty')::numeric, (l ->> 'unitPrice')::numeric,
    -- The cost kept on the original line; today's average for an added product.
    case when l ->> 'fromLine' is not null
      then (select i.unit_cost from public.sale_items i
        where i.sale_id = v_sale.id and i.line_no = (l ->> 'fromLine')::integer)
      else (select c.cost_price from public.product_costs c where c.product_id = (l ->> 'productId')::uuid)
    end,
    (l ->> 'discount')::numeric,
    (l ->> 'discountId')::uuid, case when l ->> 'discountId' is not null then l ->> 'discountName' end,
    (l ->> 'dealId')::uuid, case when l ->> 'dealId' is not null then l ->> 'discountName' end,
    (l ->> 'lineTotal')::numeric
  from jsonb_array_elements(p_plan -> 'lines') l;
  insert into public.sale_payments (sale_id, line_no, branch_id, method, amount, reference, account_id, account_label)
  select v_id, p.n, v_sale.branch_id, p.pay ->> 'method', (p.pay ->> 'amount')::numeric, p.pay ->> 'reference',
    (p.pay ->> 'accountId')::uuid, p.pay ->> 'accountLabel'
  from jsonb_array_elements(p_plan -> 'payments') with ordinality p(pay, n);
  update public.sales s set status = 'corrected' where s.id = v_sale.id;

  -- Stock moves by the difference, one movement per product, products locked in one order.
  for v_move in
    select x.product_id, sum(x.back) as change
    from (
      select i.product_id, i.qty as back from public.sale_items i where i.sale_id = v_sale.id
      union all
      select i.product_id, -i.qty from public.sale_items i where i.sale_id = v_id
    ) x
    group by x.product_id having sum(x.back) <> 0
    order by x.product_id
  loop
    update public.products p set stock_qty = p.stock_qty + v_move.change, updated_at = now()
    where p.id = v_move.product_id
    returning p.stock_qty into v_stock;
    -- POS-09: the customer has the item, so stock may go below zero; the sale says so.
    v_low := v_low or (v_move.change < 0 and v_stock < 0);
    insert into public.stock_movements
      (branch_id, product_id, type, qty_change, stock_after, unit_cost, ref_type, ref_id,
       user_id, user_name, device_tag, created_at)
    select v_sale.branch_id, v_move.product_id, 'correction', v_move.change, v_stock, c.cost_price,
      'sale', v_id::text, v_uid, v_name, v_tag, now()
    from (select 1) one
    left join public.product_costs c on c.product_id = v_move.product_id;
  end loop;
  if v_low then
    update public.sales s set flags = array['stock_negative'] where s.id = v_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'unit', x.unit, 'from', x.was, 'to', x.now)
    order by x.name), '[]') into v_items
  from (
    select min(i.name) as name, min(i.unit) as unit,
      coalesce(sum(i.qty) filter (where i.sale_id = v_sale.id), 0) as was,
      coalesce(sum(i.qty) filter (where i.sale_id = v_id), 0) as now
    from public.sale_items i where i.sale_id in (v_sale.id, v_id)
    group by i.product_id
  ) x where x.was <> x.now;

  insert into public.sale_corrections (
    branch_id, sale_id, new_sale_id, session_id, total_before, total_after, cash_change,
    ewallet_changes, items, reason, approval_id, created_by, created_by_name, device_tag
  ) values (
    v_sale.branch_id, v_sale.id, v_id, v_session, v_sale.total, (p_plan ->> 'total')::numeric, v_cash,
    v_ewallet, v_items, v_reason, p_request_id, v_uid, v_name, v_tag
  );
  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  values (
    v_sale.branch_id, 'sale.correct', v_uid, v_tag, 'sale', v_sale.id::text,
    jsonb_build_object(
      'receiptNo', v_sale.receipt_no, 'newReceiptNo', v_sale.receipt_no || '-C', 'newSaleId', v_id,
      'salesperson', v_sale.salesperson_name, 'totalBefore', v_sale.total, 'totalAfter', p_plan -> 'total',
      'cash', p_plan -> 'cashChange', 'ewallet', v_ewallet, 'items', v_items, 'requestId', p_request_id
    ),
    v_reason
  );
  return v_id;
end;
$$;

-- The sale someone may correct: the Owner any, staff their own. Behind the switch.
create function private.correctable_sale(p_sale_id uuid)
returns public.sales
language plpgsql
stable
set search_path = ''
as $$
declare
  v_sale public.sales;
begin
  if not private.feature_on(private.current_branch(), 'saleCorrections') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
  select * into v_sale from public.sales s
  where s.id = p_sale_id and s.branch_id = private.current_branch()
    and (private.is_owner() or s.salesperson_id = (select auth.uid()));
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform private.check_correctable(v_sale);
  if private.correction_late(v_sale) then
    raise exception 'correction_window_passed' using errcode = '22023';
  end if;
  return v_sale;
end;
$$;

create function private.preview_sale_correction(p_sale_id uuid, p_change jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.has_access() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  return private.plan_correction(private.correctable_sale(p_sale_id), p_change);
end;
$$;

create function private.correct_sale(
  p_sale_id uuid, p_change jsonb, p_reason text, p_refund_reference text default null, p_device_tag text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  return private.apply_correction(
    p_sale_id, private.plan_correction(private.correctable_sale(p_sale_id), p_change), p_reason,
    p_refund_reference, p_device_tag, null);
end;
$$;

create function private.request_sale_correction(
  p_sale_id uuid, p_change jsonb, p_reason text, p_device_tag text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_row public.approval_requests;
begin
  if (select auth.uid()) is null or not private.has_access() or private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  v_sale := private.correctable_sale(p_sale_id);
  begin
    insert into public.approval_requests
      (branch_id, type, target_type, target_id, before, after, reason, requested_by)
    values (
      v_sale.branch_id, 'sale_correction', 'sale', v_sale.id, private.sale_shown(v_sale),
      private.plan_correction(v_sale, p_change)
        || jsonb_build_object('receiptNo', v_sale.receipt_no, 'madeAt', v_sale.created_at,
          'methodFixed', coalesce(jsonb_typeof(p_change -> 'paid') = 'object', false)),
      private.catalog_text(p_reason, 200, true), (select auth.uid())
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

create or replace function private.apply_added_request(p_request public.approval_requests, p_refund_reference text, p_device_tag text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_sale public.sales;
begin
  if p_request.type = 'stock_count' then
    perform private.apply_stock_count(p_request.target_id, p_request.reason, p_device_tag);
  elsif p_request.type = 'sale_correction' then
    -- Outdated: voided, returned or corrected since.
    select * into v_sale from public.sales s where s.id = p_request.target_id for update;
    begin
      perform private.check_correctable(v_sale);
    exception
      when sqlstate '22023' then
        raise exception 'request_outdated' using errcode = '22023';
    end;
    perform private.apply_correction(p_request.target_id, p_request.after, p_request.reason,
      p_refund_reference, p_device_tag, p_request.id);
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end;
$$;

create function public.preview_sale_correction(p_sale_id uuid, p_change jsonb)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.preview_sale_correction(p_sale_id, p_change); $$;
create function public.correct_sale(
  p_sale_id uuid, p_change jsonb, p_reason text, p_refund_reference text default null, p_device_tag text default null
)
returns uuid language sql security invoker set search_path = ''
as $$ select private.correct_sale(p_sale_id, p_change, p_reason, p_refund_reference, p_device_tag); $$;
create function public.request_sale_correction(
  p_sale_id uuid, p_change jsonb, p_reason text, p_device_tag text default null
)
returns uuid language sql security invoker set search_path = ''
as $$ select private.request_sale_correction(p_sale_id, p_change, p_reason, p_device_tag); $$;

revoke execute on function private.check_correctable(public.sales), private.correction_late(public.sales),
  private.correction_reference(text), private.sale_shown(public.sales),
  private.plan_correction(public.sales, jsonb),
  private.apply_correction(uuid, jsonb, text, text, text, uuid), private.correctable_sale(uuid)
  from public, anon, authenticated;
revoke execute on function private.preview_sale_correction(uuid, jsonb),
  private.correct_sale(uuid, jsonb, text, text, text), private.request_sale_correction(uuid, jsonb, text, text),
  public.preview_sale_correction(uuid, jsonb), public.correct_sale(uuid, jsonb, text, text, text),
  public.request_sale_correction(uuid, jsonb, text, text)
  from public, anon;
grant execute on function private.preview_sale_correction(uuid, jsonb),
  private.correct_sale(uuid, jsonb, text, text, text), private.request_sale_correction(uuid, jsonb, text, text),
  public.preview_sale_correction(uuid, jsonb), public.correct_sale(uuid, jsonb, text, text, text),
  public.request_sale_correction(uuid, jsonb, text, text)
  to authenticated;

-- ---- The functions below are as they were, plus corrections ------------------------------------

-- A corrected sale can't be voided: its cash is in a correction. Its items can be returned.
create or replace function private.check_voidable(p_sale public.sales)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_sale.status <> 'completed' then
    raise exception 'sale_not_completed' using errcode = '22023';
  end if;
  if p_sale.correction_of is not null then
    raise exception 'sale_is_correction' using errcode = '22023';
  end if;
  if exists (select 1 from public.returns r where r.sale_id = p_sale.id) then
    raise exception 'sale_has_returns' using errcode = '22023';
  end if;
  if p_sale.session_id is null then
    raise exception 'drawer_waiting' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.drawer_sessions d where d.id = p_sale.session_id and d.status = 'open'
  ) then
    raise exception 'drawer_closed' using errcode = '22023';
  end if;
end;
$$;

-- Expected cash: the sales as first entered, plus what corrections moved in this drawer.
create or replace function private.drawer_expected(p_session_id uuid)
returns numeric(12, 2)
language sql
stable
set search_path = ''
as $$
  select s.opening_cash
    + (
        select coalesce(sum(e.amount) filter (where e.type = 'cash_in'), 0)
          - coalesce(sum(e.amount) filter (where e.type = 'cash_out'), 0)
        from public.drawer_entries e where e.session_id = s.id
      )
    + coalesce((
        select sum(p.amount)
        from public.sales sa
        join public.sale_payments p on p.sale_id = sa.id and p.method = 'cash'
        where sa.session_id = s.id and sa.status in ('completed', 'corrected')
          and sa.correction_of is null
      ), 0)
    - coalesce((
        select sum(r.cash_refund) from public.returns r where r.session_id = s.id
      ), 0)
    + coalesce((
        select sum(c.cash_change) from public.sale_corrections c where c.session_id = s.id
      ), 0)
  from public.drawer_sessions s
  where s.id = p_session_id;
$$;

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
            made_offline as "madeOffline"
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
            (select coalesce(sum(p.amount) filter (where p.method <> 'cash'), 0)
             from public.sale_payments p where p.sale_id = vo.id) as ewallet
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
        select jsonb_agg(x order by x.at)
        from (
          select f.new_sale_id as id, f.receipt_no as "receiptNo", f.salesperson_name as salesperson,
            f.created_at as at, f.created_by_name as by, f.reason, f.total_before as "totalBefore",
            f.total_after as "totalAfter", f.cash_change as cash, f.ewallet_changes as ewallet, f.items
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
    )
  );
end;
$$;

create or replace function private.sale_detail(p_sale_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_owner boolean := private.is_owner();
  v_sale public.sales;
  v_void text;
  v_correct text;
  v_done jsonb;
  v_branch public.branches;
begin
  if v_uid is null or not private.has_access() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  select * into v_sale from public.sales s
  where s.id = p_sale_id and s.branch_id = private.current_branch()
    and (
      v_owner
      or (s.salesperson_id = v_uid
        and (s.created_at at time zone 'Asia/Manila')::date
          >= private.history_window(private.manila_today()))
    );
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_branch from public.branches b where b.id = v_sale.branch_id;
  v_done := private.returned_lines(v_sale.id);

  -- 'ok', or why a void can't be asked for now.
  begin
    perform private.check_voidable(v_sale);
    v_void := 'ok';
  exception
    when sqlstate '22023' then v_void := sqlerrm;
  end;
  -- The same for a correction (POS-11).
  if not private.feature_on(v_sale.branch_id, 'saleCorrections') then
    v_correct := 'feature_off';
  elsif private.correction_late(v_sale) then
    v_correct := 'correction_window_passed';
  else
    begin
      perform private.check_correctable(v_sale);
      v_correct := 'ok';
    exception
      when sqlstate '22023' then v_correct := sqlerrm;
    end;
  end if;

  return jsonb_build_object(
    'id', v_sale.id, 'receiptNo', v_sale.receipt_no, 'madeAt', v_sale.created_at,
    'syncedAt', v_sale.synced_at, 'salesperson', v_sale.salesperson_name,
    'subtotal', v_sale.subtotal, 'discountTotal', v_sale.discount_total,
    'rounding', v_sale.rounding, 'total', v_sale.total, 'vatRate', v_sale.vat_rate,
    'vatAmount', v_sale.vat_amount, 'change', v_sale.change, 'status', v_sale.status,
    'flags', to_jsonb(v_sale.flags), 'madeOffline', v_sale.made_offline,
    'voidable', v_void,
    'correctable', v_correct,
    'correctionOf', (
      select jsonb_build_object('id', o.id, 'receiptNo', o.receipt_no, 'at', c.created_at,
        'by', c.created_by_name, 'reason', c.reason)
      from public.sales o join public.sale_corrections c on c.sale_id = o.id
      where o.id = v_sale.correction_of
    ),
    'correctedTo', (
      select jsonb_build_object('id', n.id, 'receiptNo', n.receipt_no, 'at', c.created_at,
        'by', c.created_by_name, 'reason', c.reason)
      from public.sales n join public.sale_corrections c on c.new_sale_id = n.id
      where n.correction_of = v_sale.id
    ),
    'pendingCorrection', (
      select jsonb_build_object('id', r.id, 'mine', r.requested_by = v_uid, 'reason', r.reason)
      from public.approval_requests r
      where r.type = 'sale_correction' and r.target_id = v_sale.id and r.status = 'pending'
        and (v_owner or r.requested_by = v_uid)
      limit 1
    ),
    'void', case when v_sale.status = 'voided' then jsonb_build_object(
      'at', v_sale.voided_at, 'by', v_sale.voided_by_name, 'reason', v_sale.void_reason,
      'refundReference', v_sale.void_refund_reference
    ) end,
    'pendingVoid', (
      select jsonb_build_object('id', r.id, 'mine', r.requested_by = v_uid, 'reason', r.reason)
      from public.approval_requests r
      where r.type = 'sale_void' and r.target_id = v_sale.id and r.status = 'pending'
        and (v_owner or r.requested_by = v_uid)
      order by r.created_at
      limit 1
    ),
    'pendingReturn', (
      select jsonb_build_object('id', r.id, 'mine', r.requested_by = v_uid, 'reason', r.reason,
        'refund', r.after -> 'refund', 'method', r.after -> 'method')
      from public.approval_requests r
      where r.type = 'sale_return' and r.target_id = v_sale.id and r.status = 'pending'
        and (v_owner or r.requested_by = v_uid)
      order by r.created_at
      limit 1
    ),
    'returnWindow', jsonb_build_object(
      'days', v_branch.return_window_days,
      'late', private.manila_today() - (v_sale.created_at at time zone 'Asia/Manila')::date
        > v_branch.return_window_days
    ),
    'roundCash', v_branch.round_cash,
    -- Refunded so far by each method, so a new return can't give back more than was paid.
    'refunded', coalesce((
      select jsonb_object_agg(x.method, x.amount)
      from (
        select r.refund_method as method, sum(r.refund_amount) as amount
        from public.returns r where r.sale_id = v_sale.id group by 1
      ) x
    ), '{}'::jsonb),
    'returns', coalesce((
      select jsonb_agg(jsonb_build_object(
        'at', r.created_at, 'by', r.created_by_name, 'reason', r.reason,
        'refund', r.refund_amount, 'cashRefund', r.cash_refund, 'method', r.refund_method,
        'refundReference', r.refund_reference, 'defective', r.defective,
        'items', (
          select jsonb_agg(jsonb_build_object('name', i -> 'name', 'unit', i -> 'unit',
            'qty', i -> 'qty', 'condition', i -> 'condition', 'refund', i -> 'refund'))
          from jsonb_array_elements(r.items) i
        )
      ) order by r.created_at)
      from public.returns r where r.sale_id = v_sale.id
    ), '[]'::jsonb),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'lineNo', i.line_no, 'productId', i.product_id, 'discountId', i.discount_id,
        'dealId', i.deal_id, 'name', i.name, 'sku', i.sku, 'unit', i.unit, 'qty', i.qty,
        'unitPrice', i.unit_price, 'discount', i.discount,
        'discountName', coalesce(i.discount_name, i.deal_name), 'lineTotal', i.line_total,
        'returnedQty', coalesce((v_done -> i.line_no::text ->> 'qty')::numeric, 0),
        'refunded', coalesce((v_done -> i.line_no::text ->> 'refund')::numeric, 0)
      ) order by i.line_no)
      from public.sale_items i where i.sale_id = v_sale.id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method', p.method, 'amount', p.amount, 'reference', p.reference,
        'accountLabel', p.account_label
      ) order by p.line_no)
      from public.sale_payments p where p.sale_id = v_sale.id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function private.sales_history(
  p_from date,
  p_to date,
  p_salesperson uuid default null,
  p_before timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_today date := private.manila_today();
  v_owner boolean;
  v_from date;
  v_to date;
  v_who uuid;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_rows jsonb;
  v_more boolean;
begin
  if v_uid is null or not private.has_access() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  v_owner := private.is_owner();
  v_to := least(coalesce(p_to, v_today), v_today);
  v_from := coalesce(p_from, private.history_window(v_today));
  if not v_owner then
    v_from := greatest(v_from, private.history_window(v_today));
    v_who := v_uid;
  else
    v_who := p_salesperson;
  end if;
  if v_from > v_to then
    return jsonb_build_object('sales', '[]'::jsonb, 'days', '[]'::jsonb, 'hasMore', false,
      'from', v_from, 'to', v_to);
  end if;

  with picked as (
    select s.* from public.sales s
    where s.branch_id = v_branch
      and (v_who is null or s.salesperson_id = v_who)
      and s.created_at >= (v_from::timestamp at time zone 'Asia/Manila')
      and s.created_at < ((v_to + 1)::timestamp at time zone 'Asia/Manila')
      and (p_before is null or (s.created_at, s.id) < (p_before, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
    order by s.created_at desc, s.id desc
    limit v_limit + 1
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'receiptNo', p.receipt_no, 'madeAt', p.created_at,
      'salesperson', p.salesperson_name, 'total', p.total,
      -- As the customer counts them: whole units by quantity, a weighed line as one item.
      'items', (
        select coalesce(sum(case when i.unit in ('kg', 'L') then 1 else i.qty end), 0)
        from public.sale_items i where i.sale_id = p.id
      ),
      'methods', (
        select coalesce(jsonb_agg(distinct sp.method), '[]'::jsonb)
        from public.sale_payments sp where sp.sale_id = p.id
      ),
      'status', p.status, 'correction', p.correction_of is not null, 'flags', to_jsonb(p.flags), 'madeOffline', p.made_offline,
      -- POS-10: 'all' when every unit came back, 'some' after a partial return, null otherwise.
      'returned', (
        select case when sum(x.back) >= (select sum(i.qty) from public.sale_items i where i.sale_id = p.id)
          then 'all' else 'some' end
        from (
          select (it ->> 'qty')::numeric as back
          from public.returns r, jsonb_array_elements(r.items) it
          where r.sale_id = p.id
        ) x
        having count(*) > 0
      )
    ) order by p.created_at desc, p.id desc) filter (where n <= v_limit), '[]'::jsonb),
    count(*) > v_limit
  into v_rows, v_more
  from (select picked.*, row_number() over (order by created_at desc, id desc) as n from picked) p;

  return jsonb_build_object(
    'sales', v_rows,
    'hasMore', v_more,
    'from', v_from,
    'to', v_to,
    -- Each day's completed sales in the range, for the day headings.
    'days', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'count', d.count, 'total', d.total) order by d.day desc)
      from (
        select (s.created_at at time zone 'Asia/Manila')::date as day, count(*) as count,
          sum(s.total) as total
        from public.sales s
        where s.branch_id = v_branch and s.status = 'completed'
          and (v_who is null or s.salesperson_id = v_who)
          and s.created_at >= (v_from::timestamp at time zone 'Asia/Manila')
          and s.created_at < ((v_to + 1)::timestamp at time zone 'Asia/Manila')
        group by 1
      ) d
    ), '[]'::jsonb)
  );
end;
$$;
