-- POS-03, POS-14 (the owner's decision of Dec 26, 2026): with internet, a sale whose price,
-- preset discount or deal is not the store's is refused, and the phone loads the new ones. A
-- sale made offline is still never refused: it is kept, flagged, and listed for the Owner under
-- "Needs a look" (SEC-14).
--
--   complete_sale       raises price_changed, discount_changed or deal_changed (detail: the name)
--   owner_needs_a_look  also returns salePrice {kind, at, name, userId, day, count, saleId, less}
--
-- An older app that gets the new refusal sends the sale again as offline, so none is lost.

CREATE OR REPLACE FUNCTION private.complete_sale(p_sale jsonb, p_device_tag text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_branch text := private.current_branch();
  v_tag text := private.valid_device_tag(p_device_tag);
  v_id uuid;
  v_existing public.sales;
  v_sale public.sales;
  v_profile public.profiles;
  v_settings public.branches;
  v_offline boolean;
  v_round boolean;
  v_rate numeric(4, 2);
  v_made timestamptz;
  v_flags text[] := '{}';
  v_line jsonb;
  v_pay jsonb;
  v_product public.products;
  v_qty numeric;
  v_price numeric(12, 2);
  v_gross numeric(12, 2);
  v_discount public.discounts;
  v_deal public.deals;
  v_deal_lines jsonb := '{}';
  v_deal_key text;
  v_off numeric(12, 2);
  v_expected numeric;
  v_subtotal numeric(12, 2) := 0;
  v_discount_total numeric(12, 2) := 0;
  v_goods numeric(12, 2);
  v_noncash numeric(12, 2) := 0;
  v_cash_part numeric(12, 2);
  v_cash_due numeric(12, 2) := 0;
  v_tendered numeric(12, 2);
  v_rounding numeric(4, 2) := 0;
  v_total numeric(12, 2);
  v_change numeric(12, 2) := 0;
  v_session public.drawer_sessions;
  v_stock numeric;
  v_ref text;
  v_refs text[] := '{}';
  v_account public.payment_accounts;
  v_dupes uuid[] := '{}';
  v_taken boolean;
  v_credit numeric(12, 2);
  v_customer public.customers;
  v_approval uuid;
  v_n integer := 0;
begin
  if v_uid is null or not private.has_access() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if p_sale is null or jsonb_typeof(p_sale) <> 'object' or v_tag is null
    or jsonb_typeof(p_sale -> 'lines') is distinct from 'array'
    or jsonb_typeof(p_sale -> 'payments') is distinct from 'array'
    or jsonb_array_length(p_sale -> 'lines') not between 1 and 200
    or jsonb_array_length(p_sale -> 'payments') not between 1 and 4
    or jsonb_typeof(p_sale -> 'round_cash') is distinct from 'boolean'
    or jsonb_typeof(p_sale -> 'offline') is distinct from 'boolean'
    or jsonb_typeof(p_sale -> 'total') is distinct from 'number'
    or jsonb_typeof(p_sale -> 'vat_rate') not in ('number', 'null') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_id := (p_sale ->> 'id')::uuid;

  -- POS-06: sent before (a retry after a lost answer): the first result, unchanged.
  select * into v_existing from public.sales s where s.id = v_id;
  if found then
    if v_existing.branch_id <> v_branch or v_existing.salesperson_id <> v_uid then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    return private.sale_result(v_existing);
  end if;

  select * into v_profile from public.profiles p where p.id = v_uid;
  select * into v_settings from public.branches b where b.id = v_branch;
  v_offline := (p_sale ->> 'offline')::boolean;
  v_round := (p_sale ->> 'round_cash')::boolean;
  v_rate := (p_sale ->> 'vat_rate')::numeric(4, 2);

  -- POS-08: the receipt number names this user and this device.
  if p_sale ->> 'receipt_no' !~ ('^' || v_profile.user_code || '-[0-9]{8}-' || v_tag || '-[0-9]{1,6}$') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- When it was made, by the device's clock. A clock far ahead is not believed.
  v_made := (p_sale ->> 'made_at')::timestamptz;
  if v_made is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_made > now() + interval '10 minutes' then
    v_made := now();
    v_flags := v_flags || 'clock_ahead'::text;
  end if;

  -- POS-14: the device's settings are kept; that they changed since is only flagged.
  if v_round is distinct from v_settings.round_cash
    or v_rate is distinct from (case when v_settings.vat_registered then v_settings.vat_rate end) then
    v_flags := v_flags || 'settings_changed'::text;
  end if;

  -- The products, locked in one order so two sales of the same items never wait on each other.
  perform 1 from public.products p
  where p.id in (
    select (l ->> 'product_id')::uuid from jsonb_array_elements(p_sale -> 'lines') l
  )
  order by p.id
  for update;

  insert into public.sales (
    id, branch_id, receipt_no, salesperson_id, salesperson_name, device_tag, subtotal,
    total, vat_rate, vat_amount, made_offline, created_at
  )
  values (
    v_id, v_branch, p_sale ->> 'receipt_no', v_uid, v_profile.display_name, v_tag, 0.01,
    0.01, null, null, v_offline, v_made
  );

  -- Lines: the device's price, quantity and discount; the server's names, units and costs.
  for v_line in select * from jsonb_array_elements(p_sale -> 'lines') loop
    v_n := v_n + 1;
    if jsonb_typeof(v_line) <> 'object'
      or jsonb_typeof(v_line -> 'qty') is distinct from 'number'
      or jsonb_typeof(v_line -> 'unit_price') is distinct from 'number' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    select * into v_product from public.products p
    where p.id = (v_line ->> 'product_id')::uuid and p.branch_id = v_branch;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    v_qty := (v_line ->> 'qty')::numeric;
    v_price := (v_line ->> 'unit_price')::numeric;
    if v_qty <= 0 or v_qty > 100000 or v_price <> (v_line ->> 'unit_price')::numeric then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    perform private.require_qty(v_product, v_qty);
    v_gross := round(v_qty * v_price, 2);

    if not v_product.active then
      v_flags := v_flags || 'product_inactive'::text;
    end if;
    if v_price <> v_product.sell_price then
      if not v_offline then
        raise exception 'price_changed' using errcode = 'P0001', detail = v_product.name;
      end if;
      v_flags := v_flags || 'price_changed'::text;
    end if;

    -- POS-03: a preset discount, or a share of a deal, as the device gave it. POS-14: one that
    -- no longer matches is refused online; offline, kept and flagged.
    v_discount := null;
    v_deal := null;
    v_off := 0;
    if v_line ? 'discount_id' and jsonb_typeof(v_line -> 'discount_id') <> 'null'
      and v_line ? 'deal_id' and jsonb_typeof(v_line -> 'deal_id') <> 'null' then
      raise exception 'invalid_input' using errcode = '22023';
    elsif v_line ? 'discount_id' and jsonb_typeof(v_line -> 'discount_id') <> 'null' then
      if jsonb_typeof(v_line -> 'discount') is distinct from 'number' then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_off := (v_line ->> 'discount')::numeric;
      if v_off <= 0 or v_off > v_gross or v_off <> (v_line ->> 'discount')::numeric then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      select * into v_discount from public.discounts d
      where d.id = (v_line ->> 'discount_id')::uuid and d.branch_id = v_branch;
      if not found then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
      v_expected := private.discount_amount(v_discount, v_product, v_qty, v_price);
      if v_expected is distinct from v_off then
        if not v_offline then
          raise exception 'discount_changed' using errcode = 'P0001', detail = v_discount.name;
        end if;
        v_flags := v_flags || 'discount_changed'::text;
      end if;
    elsif v_line ? 'deal_id' and jsonb_typeof(v_line -> 'deal_id') <> 'null' then
      if jsonb_typeof(v_line -> 'discount') is distinct from 'number' then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_off := (v_line ->> 'discount')::numeric;
      if v_off < 0 or v_off > v_gross or v_off <> (v_line ->> 'discount')::numeric then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      select * into v_deal from public.deals d
      where d.id = (v_line ->> 'deal_id')::uuid and d.branch_id = v_branch;
      if not found then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
      -- Checked once all its lines are in.
      v_deal_lines := jsonb_set(
        v_deal_lines, array[v_deal.id::text],
        coalesce(v_deal_lines -> v_deal.id::text, '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object('product_id', v_product.id, 'qty', v_qty, 'price', v_price, 'discount', v_off)
        )
      );
    elsif v_line ? 'discount' and jsonb_typeof(v_line -> 'discount') <> 'null'
      and (v_line ->> 'discount')::numeric <> 0 then
      -- Staff never type a discount: one without a preset or deal is refused.
      raise exception 'invalid_input' using errcode = '22023';
    end if;

    insert into public.sale_items (
      sale_id, line_no, product_id, name, sku, unit, qty, unit_price, list_price, unit_cost,
      discount, discount_id, discount_name, deal_id, deal_name, line_total
    )
    select
      v_id, v_n, v_product.id, v_product.name, v_product.sku, v_product.unit, v_qty, v_price,
      case when v_price <> v_product.sell_price then v_product.sell_price end,
      c.cost_price, v_off, v_discount.id, v_discount.name, v_deal.id, v_deal.name,
      v_gross - v_off
    from (select 1) one
    left join public.product_costs c on c.product_id = v_product.id;
    v_subtotal := v_subtotal + v_gross;
    v_discount_total := v_discount_total + v_off;

    -- POS-09: the item is in hand, so stock may go below zero; the sale says so.
    update public.products p set stock_qty = p.stock_qty - v_qty, updated_at = now()
    where p.id = v_product.id
    returning p.stock_qty into v_stock;
    if v_stock < 0 then
      v_flags := v_flags || 'stock_negative'::text;
    end if;
    insert into public.stock_movements
      (branch_id, product_id, type, qty_change, stock_after, unit_cost, ref_type, ref_id,
       user_id, user_name, device_tag, created_at)
    select v_branch, v_product.id, 'sale', -v_qty, v_stock, c.cost_price, 'sale', v_id::text,
      v_uid, v_profile.display_name, v_tag, now()
    from (select 1) one
    left join public.product_costs c on c.product_id = v_product.id;
  end loop;

  -- Each deal: the saving now, against what the device took off over its lines.
  for v_deal_key in select jsonb_object_keys(v_deal_lines) loop
    select * into v_deal from public.deals d where d.id = v_deal_key::uuid;
    v_expected := private.deal_discount(v_deal, v_deal_lines -> v_deal_key);
    if v_expected is distinct from (
      select sum((l ->> 'discount')::numeric) from jsonb_array_elements(v_deal_lines -> v_deal_key) l
    ) then
      if not v_offline then
        raise exception 'deal_changed' using errcode = 'P0001', detail = v_deal.name;
      end if;
      v_flags := v_flags || 'deal_changed'::text;
    end if;
  end loop;
  v_goods := v_subtotal - v_discount_total;

  -- Payments: GCash and Maya exact; cash covers the rest, rounded to the peso if the device
  -- had rounding on (exactly PHP 0.50 up).
  v_n := 0;
  for v_pay in select * from jsonb_array_elements(p_sale -> 'payments') loop
    if jsonb_typeof(v_pay) <> 'object'
      or jsonb_typeof(v_pay -> 'amount') is distinct from 'number'
      or (v_pay ->> 'amount')::numeric <= 0
      or (v_pay ->> 'amount')::numeric <> round((v_pay ->> 'amount')::numeric, 2) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    if v_pay ->> 'method' in ('gcash', 'maya') then
      v_noncash := v_noncash + (v_pay ->> 'amount')::numeric;
    elsif v_pay ->> 'method' = 'credit' and private.feature_on(v_branch, 'credit') then
      if v_credit is not null or v_pay ->> 'reference' is not null or v_pay ->> 'account_id' is not null then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_credit := (v_pay ->> 'amount')::numeric;
      v_noncash := v_noncash + v_credit;
    elsif v_pay ->> 'method' = 'cash' then
      if v_tendered is not null then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_tendered := (v_pay ->> 'amount')::numeric;
    else
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  end loop;

  if v_noncash > v_goods then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_cash_part := v_goods - v_noncash;
  v_cash_due := case when v_round then round(v_cash_part, 0) else v_cash_part end;
  v_rounding := v_cash_due - v_cash_part;
  if v_cash_due > 0 then
    if v_tendered is null then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    if v_tendered < v_cash_due then
      raise exception 'cash_short' using errcode = 'P0001';
    end if;
    v_change := v_tendered - v_cash_due;
  elsif v_tendered is not null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_total := v_goods + v_rounding;

  -- The device showed the same total, or something is wrong with what it sent.
  if (p_sale ->> 'total')::numeric <> v_total then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  -- CRED-02: a customer, and only for utang; within the limit, or with the Owner's approval.
  if (v_credit is null) <> (p_sale ->> 'customer_id' is null) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_credit is not null then
    if v_offline then
      raise exception 'credit_offline' using errcode = '22023';
    end if;
    v_approval := private.credit_allowed((p_sale ->> 'customer_id')::uuid, v_branch, v_credit);
    select * into v_customer from public.customers c where c.id = (p_sale ->> 'customer_id')::uuid;
  end if;

  for v_pay in select * from jsonb_array_elements(p_sale -> 'payments') loop
    v_n := v_n + 1;
    if v_pay ->> 'method' = 'credit' then
      insert into public.sale_payments (sale_id, line_no, branch_id, method, amount)
      values (v_id, v_n, v_branch, 'credit', v_credit);
      continue;
    end if;
    if v_pay ->> 'method' = 'cash' then
      insert into public.sale_payments (sale_id, line_no, branch_id, method, amount)
      values (v_id, v_n, v_branch, 'cash', v_cash_due);
      continue;
    end if;

    -- A reference as the customer's app shows it, without spaces, in capitals.
    v_ref := upper(regexp_replace(coalesce(v_pay ->> 'reference', ''), '\s', '', 'g'));
    if v_ref !~ '^[A-Z0-9-]{4,40}$' or v_ref = any (v_refs) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_refs := v_refs || v_ref;

    v_account := null;
    if v_pay ? 'account_id' and jsonb_typeof(v_pay -> 'account_id') <> 'null' then
      select * into v_account from public.payment_accounts a
      where a.id = (v_pay ->> 'account_id')::uuid and a.branch_id = v_branch
        and a.provider = v_pay ->> 'method';
      if not found then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
    end if;

    -- POS-13: already on another sale? Refused online; offline, saved and flagged.
    select coalesce(array_agg(distinct p.sale_id), '{}') into v_dupes
    from public.sale_payments p
    join public.sales o on o.id = p.sale_id and o.status <> 'corrected'
    where p.branch_id = v_branch and p.method = v_pay ->> 'method' and p.reference = v_ref
      and p.sale_id <> v_id;
    v_taken := private.reference_on_credit(v_branch, v_pay ->> 'method', v_ref);
    if cardinality(v_dupes) > 0 or v_taken then
      if not v_offline then
        raise exception 'duplicate_reference' using errcode = 'P0001', detail = v_ref;
      end if;
      if not 'duplicate_reference' = any (v_flags) then
        v_flags := v_flags || 'duplicate_reference'::text;
      end if;
      update public.sales s set flags = s.flags || 'duplicate_reference'::text
      where s.id = any (v_dupes) and not 'duplicate_reference' = any (s.flags);
      insert into public.audit_logs
        (branch_id, action, actor_id, device_tag, target_type, target_id, after)
      values (
        v_branch, 'sale.duplicateReference', v_uid, v_tag, 'sale', v_id::text,
        jsonb_build_object(
          'receiptNo', p_sale ->> 'receipt_no', 'method', v_pay ->> 'method',
          'reference', v_ref, 'amount', (v_pay ->> 'amount')::numeric,
          'others', coalesce((select jsonb_agg(s.receipt_no) from public.sales s where s.id = any (v_dupes)), '[]'::jsonb)
            || case when v_taken then '["an utang payment"]'::jsonb else '[]'::jsonb end
        )
      );
    end if;

    insert into public.sale_payments
      (sale_id, line_no, branch_id, method, amount, reference, account_id, account_label)
    values (
      v_id, v_n, v_branch, v_pay ->> 'method', (v_pay ->> 'amount')::numeric, v_ref,
      v_account.id, v_account.label
    );
  end loop;

  -- POS-14: today's open drawer, or none: the sale waits for the next one to open.
  select * into v_session from public.drawer_sessions s
  where s.branch_id = v_branch and s.status = 'open' and s.business_date = private.manila_today();
  if found and (v_made at time zone 'Asia/Manila')::date < v_session.business_date then
    v_flags := v_flags || 'late'::text;
  end if;

  update public.sales s set
    subtotal = v_subtotal,
    discount_total = v_discount_total,
    rounding = v_rounding,
    total = v_total,
    vat_rate = v_rate,
    vat_amount = case when v_rate is not null
      then round(v_goods * v_rate / (100 + v_rate), 2) end,
    change = v_change,
    session_id = v_session.id,
    customer_id = v_customer.id,
    customer_name = v_customer.name,
    credit_approval_id = v_approval,
    flags = (select coalesce(array_agg(distinct f order by f), '{}') from unnest(v_flags) f)
  where s.id = v_id
  returning * into v_sale;
  if v_credit is not null then
    perform private.credit_post(v_customer.id, 'charge', v_credit, v_id, v_tag);
  end if;

  return private.sale_result(v_sale);
exception
  when unique_violation then
    -- The same sale arriving twice at the same moment: the first one won; return it.
    select * into v_existing from public.sales s where s.id = v_id;
    if found and v_existing.salesperson_id = v_uid then
      return private.sale_result(v_existing);
    end if;
    raise exception 'receipt_taken' using errcode = '23505';
  when invalid_text_representation or numeric_value_out_of_range or check_violation
    or not_null_violation or invalid_datetime_format or datetime_field_overflow then
    raise exception 'invalid_input' using errcode = '22023';
end;
$function$;

CREATE OR REPLACE FUNCTION private.owner_needs_a_look()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_branch text := private.current_branch();
  v_since timestamptz := now() - interval '7 days';
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(x.item order by x.at desc)
    from (
      select items.at, items.item
      from (
        -- A role change (AUTH-03).
        select a.created_at as at, jsonb_build_object(
            'kind', 'roleChange', 'at', a.created_at,
            'name', coalesce(target.display_name, 'A user'),
            'before', a.before ->> 'role', 'after', a.after ->> 'role',
            'by', coalesce(actor.display_name, '')) as item
        from public.audit_logs a
        left join public.profiles target on target.id::text = a.target_id
        left join public.profiles actor on actor.id = a.actor_id
        where a.branch_id = v_branch and a.action = 'user.setRole' and a.created_at >= v_since

        union all

        -- An Owner's sign-in on a device that Owner never signed in on before (SYS-02).
        select a.created_at, jsonb_build_object(
            'kind', 'newDevice', 'at', a.created_at,
            'name', p.display_name, 'deviceTag', a.device_tag)
        from public.audit_logs a
        join public.profiles p on p.id = a.actor_id and p.role = 'owner'
        where a.branch_id = v_branch and a.action = 'auth.signIn' and a.created_at >= v_since
          and a.device_tag is not null
          and not exists (
            select 1 from public.audit_logs e
            where e.action = 'auth.signIn' and e.actor_id = a.actor_id
              and e.device_tag = a.device_tag and e.created_at < a.created_at
          )

        union all

        -- 3 or more void or return requests by one person in one day (POS-10).
        select max(r.created_at), jsonb_build_object(
            'kind', 'manyRequests', 'at', max(r.created_at),
            'name', min(p.display_name),
            'day', (r.created_at at time zone 'Asia/Manila')::date,
            'count', count(*))
        from public.approval_requests r
        join public.profiles p on p.id = r.requested_by
        where r.branch_id = v_branch and r.type in ('sale_void', 'sale_return')
          and r.created_at >= v_since
        group by r.requested_by, (r.created_at at time zone 'Asia/Manila')::date
        having count(*) >= 3

        union all

        -- POS-14: sales kept although a price, discount or deal was not the store's. One item
        -- per person and day. `less`: how far the prices were below the store's.
        select max(s.synced_at), jsonb_build_object(
            'kind', 'salePrice', 'at', max(s.synced_at),
            'name', min(s.salesperson_name), 'userId', s.salesperson_id,
            'day', (s.created_at at time zone 'Asia/Manila')::date,
            'count', count(*),
            'saleId', case when count(*) = 1 then min(s.id::text) end,
            'less', coalesce(sum(l.less), 0))
        from public.sales s
        left join lateral (
          select sum(round(i.qty * (i.list_price - i.unit_price), 2)) as less
          from public.sale_items i
          where i.sale_id = s.id and i.list_price is not null
        ) l on true
        where s.branch_id = v_branch and s.synced_at >= v_since and s.status <> 'corrected'
          and s.made_offline and s.flags && array['price_changed', 'discount_changed', 'deal_changed']
        group by s.salesperson_id, (s.created_at at time zone 'Asia/Manila')::date
      ) items
      order by items.at desc
      limit 50
    ) x
  ), '[]'::jsonb);
end;
$function$;
