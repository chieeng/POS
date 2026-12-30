-- Utang money given back (CRED-03; Ritchie's decision of Dec 23, 2026, replacing the Dec 22 one).
-- When the store owes a customer (they had paid utang that a void, return or correction then took
-- off), the money is given back with the Owner's approval:
--   * staff ask; the Owner approves in Approvals, and approving counts as handed back. The Owner
--     can also give it back directly from the customer's page;
--   * cash, GCash or Maya. Cash comes out of today's open drawer (none open: no cash back); GCash
--     and Maya carry the reference of the money sent back and don't touch the drawer;
--   * until then the credit stays usable by the next utang sale, and only what the store still
--     owes can be given back, so it is never paid out twice.
-- Behind the "Utang (credit)" switch like the rest of utang. Adds no table and rewrites no rows: it
-- widens the ledger's and the approvals' checks, and replaces four small functions.

-- ---- The ledger: a 'refund' line moves the balance up towards 0 ----------------------------------
alter table public.credit_ledger
  drop constraint credit_ledger_type_check,
  add constraint credit_ledger_type_check
    check (type in ('charge', 'payment', 'void', 'return', 'correction', 'refund')),
  drop constraint credit_ledger_check,
  add constraint credit_ledger_check check ((type in ('payment', 'refund')) = (method is not null)),
  drop constraint credit_ledger_check1,
  add constraint credit_ledger_check1 check ((type in ('payment', 'refund')) = (sale_id is null)),
  drop constraint credit_ledger_check2,
  add constraint credit_ledger_check2
    check (type = 'correction' or (type in ('charge', 'refund')) = (amount > 0));

alter table public.approval_requests
  drop constraint approval_requests_type_check,
  add constraint approval_requests_type_check
    check (type in ('product_edit', 'stock_adjustment', 'stock_in_correction', 'sale_void',
      'sale_return', 'attendance_fix', 'stock_count', 'sale_correction', 'credit_over_limit',
      'credit_refund'));

-- ---- Giving it back ------------------------------------------------------------------------------
-- The customer row is locked by the caller. p_amount comes off what the store owes; cash is handed
-- over in whole pesos when the store rounds cash (exactly .50 up, as for payments).
create function private.credit_refund_post(
  p_customer public.customers, p_amount numeric, p_method text, p_reference text,
  p_device_tag text, p_id uuid default gen_random_uuid(), p_request uuid default null
)
returns public.credit_ledger
language plpgsql
set search_path = ''
as $$
declare
  v_session uuid;
  v_round boolean;
  v_cash numeric(12, 2);
  v_ref text;
  v_row public.credit_ledger;
begin
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2)
    or p_method is null or p_method not in ('cash', 'gcash', 'maya') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_amount > -p_customer.balance then
    raise exception 'refund_too_large' using errcode = '22023';
  end if;
  if p_method = 'cash' then
    select d.id into v_session from public.drawer_sessions d
    where d.branch_id = p_customer.branch_id and d.status = 'open'
      and d.business_date = private.manila_today();
    if v_session is null then
      raise exception 'drawer_not_open' using errcode = 'P0001';
    end if;
    select b.round_cash into v_round from public.branches b where b.id = p_customer.branch_id;
    v_cash := case when v_round then round(p_amount, 0) else p_amount end;
    if v_cash <= 0 then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_row := private.credit_post(p_customer.id, 'refund', p_amount, null, p_device_tag, p_id, 'cash',
      null, null, null, v_cash, v_session);
  else
    v_ref := private.correction_reference(p_reference);
    if private.reference_on_credit(p_customer.branch_id, p_method, v_ref) then
      raise exception 'duplicate_reference' using errcode = 'P0001', detail = v_ref;
    end if;
    v_row := private.credit_post(p_customer.id, 'refund', p_amount, null, p_device_tag, p_id, p_method,
      v_ref);
  end if;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (p_customer.branch_id, 'credit.refund', (select auth.uid()), v_row.device_tag, 'customer',
    p_customer.id::text,
    jsonb_build_object('name', p_customer.name, 'method', p_method, 'amount', p_amount, 'cash', v_cash,
      'reference', v_ref, 'balanceBefore', p_customer.balance, 'balanceAfter', v_row.balance_after,
      'request', p_request));
  return v_row;
end;
$$;

-- The Owner gives it back now. p_amount is what the Owner saw owed: if it changed meanwhile,
-- nothing happens (balance_changed). p_id makes sending it again after a lost answer take it once.
-- Errors: feature_off, not_found, invalid_input, nothing_owed, balance_changed, drawer_not_open,
-- duplicate_reference.
create function private.give_credit_refund(
  p_id uuid, p_customer_id uuid, p_method text, p_amount numeric, p_reference text default null,
  p_device_tag text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer public.customers;
  v_row public.credit_ledger;
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  perform private.require_credit();
  if p_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- The drawer before the customer, as everywhere else.
  if p_method = 'cash' then
    perform 1 from public.drawer_sessions d
    where d.branch_id = private.current_branch() and d.status = 'open'
      and d.business_date = private.manila_today()
    for update;
  end if;
  select * into v_customer from public.customers c
  where c.id = p_customer_id and c.branch_id = private.current_branch() for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into v_row from public.credit_ledger l where l.id = p_id;
  if found then
    if v_row.customer_id <> v_customer.id or v_row.type <> 'refund' or v_row.user_id <> (select auth.uid()) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  else
    if v_customer.balance >= 0 then
      raise exception 'nothing_owed' using errcode = '22023';
    end if;
    if p_amount is null or p_amount <> -v_customer.balance then
      raise exception 'balance_changed' using errcode = '22023';
    end if;
    v_row := private.credit_refund_post(v_customer, p_amount, p_method, p_reference, p_device_tag, p_id);
  end if;
  return private.credit_refund_shown(v_row, v_customer.name);
end;
$$;

-- What the on-screen note shows.
create function private.credit_refund_shown(p_row public.credit_ledger, p_name text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_row.id, 'at', p_row.created_at, 'customer', p_name, 'method', p_row.method,
    'amount', p_row.amount, 'cash', p_row.cash_amount, 'reference', p_row.reference,
    'before', p_row.balance_after - p_row.amount, 'after', p_row.balance_after, 'by', p_row.user_name);
$$;

-- Staff ask the Owner to give back everything the store owes the customer now.
-- Errors: feature_off, customer_not_found, invalid_input, nothing_owed, request_pending.
create function private.request_credit_refund(
  p_customer_id uuid, p_method text, p_reason text, p_device_tag text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer public.customers;
  v_row public.approval_requests;
begin
  if (select auth.uid()) is null or not private.has_access() or private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  perform private.require_credit();
  if p_method is null or p_method not in ('cash', 'gcash', 'maya') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_customer from public.customers c
  where c.id = p_customer_id and c.branch_id = private.current_branch();
  if not found then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;
  if v_customer.balance >= 0 then
    raise exception 'nothing_owed' using errcode = '22023';
  end if;
  begin
    insert into public.approval_requests
      (branch_id, type, target_type, target_id, before, after, reason, requested_by)
    values (v_customer.branch_id, 'credit_refund', 'customer', v_customer.id,
      jsonb_build_object('balance', v_customer.balance),
      jsonb_build_object('customer', v_customer.name, 'amount', -v_customer.balance, 'method', p_method),
      private.catalog_text(p_reason, 200, true), (select auth.uid()))
    returning * into v_row;
  exception
    when unique_violation then
      raise exception 'request_pending' using errcode = '23505';
  end;
  perform private.log_approval('approval.request', v_row, p_device_tag);
  return v_row.id;
end;
$$;

-- Approving gives it back now, as the Owner, with the reference of a GCash/Maya transfer.
-- Outdated when the switch is off or the store now owes less than was asked (the credit was used).
create or replace function private.apply_added_request(p_request public.approval_requests, p_refund_reference text, p_device_tag text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_sale public.sales;
  v_customer public.customers;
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
  elsif p_request.type = 'credit_over_limit' then
    -- Approving writes nothing: the sale uses it (private.credit_allowed).
    if not exists (select 1 from public.customers c where c.id = p_request.target_id and c.active)
      or not private.feature_on(p_request.branch_id, 'credit') then
      raise exception 'request_outdated' using errcode = '22023';
    end if;
  elsif p_request.type = 'credit_refund' then
    if not private.feature_on(p_request.branch_id, 'credit') then
      raise exception 'request_outdated' using errcode = '22023';
    end if;
    if p_request.after ->> 'method' = 'cash' then
      perform 1 from public.drawer_sessions d
      where d.branch_id = p_request.branch_id and d.status = 'open'
        and d.business_date = private.manila_today()
      for update;
    end if;
    select * into v_customer from public.customers c where c.id = p_request.target_id for update;
    if not found or -v_customer.balance < (p_request.after ->> 'amount')::numeric then
      raise exception 'request_outdated' using errcode = '22023';
    end if;
    perform private.credit_refund_post(v_customer, (p_request.after ->> 'amount')::numeric,
      p_request.after ->> 'method', p_refund_reference, p_device_tag, gen_random_uuid(), p_request.id);
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end;
$$;

-- ---- Aging: money given back undoes the payment it came from ------------------------------------
create or replace function private.credit_aging(p_branch text, p_customer_id uuid default null)
returns table (customer_id uuid, d30 numeric, d60 numeric, d90 numeric, over numeric)
language sql
stable
set search_path = ''
as $$
  with charged as (
    select l.customer_id, coalesce(s.correction_of, s.id) as root,
      private.manila_today() - (min(s.created_at) at time zone 'Asia/Manila')::date as days,
      min(s.created_at) as made, sum(l.amount) as amount
    from public.credit_ledger l
    join public.sales s on s.id = l.sale_id
    where l.branch_id = p_branch and (p_customer_id is null or l.customer_id = p_customer_id)
    group by 1, 2
    having sum(l.amount) > 0
  ),
  paid as (
    select l.customer_id, -sum(l.amount) as amount
    from public.credit_ledger l
    where l.branch_id = p_branch and l.type in ('payment', 'refund')
      and (p_customer_id is null or l.customer_id = p_customer_id)
    group by 1
  ),
  open as (
    select c.customer_id, c.days,
      greatest(0, least(c.amount,
        sum(c.amount) over (partition by c.customer_id order by c.made, c.root) - coalesce(p.amount, 0))) as left_open
    from charged c left join paid p on p.customer_id = c.customer_id
  )
  select o.customer_id,
    coalesce(sum(o.left_open) filter (where o.days <= 30), 0),
    coalesce(sum(o.left_open) filter (where o.days between 31 and 60), 0),
    coalesce(sum(o.left_open) filter (where o.days between 61 and 90), 0),
    coalesce(sum(o.left_open) filter (where o.days > 90), 0)
  from open o group by o.customer_id;
$$;

-- ---- The drawer: cash given back comes out of it (SHIFT-03) ------------------------------------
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
    + coalesce((
        select sum(case when l.type = 'refund' then -l.cash_amount else l.cash_amount end)
        from public.credit_ledger l where l.session_id = s.id
      ), 0)
  from public.drawer_sessions s
  where s.id = p_session_id;
$$;

-- SHIFT-04: the utang money given back on the drawer's day, by cash out of this drawer and by
-- GCash and Maya. Added to the drawer report's answer only when there is any.
create function private.drawer_utang_back(p_session_id uuid)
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
    with back as (
      select l.*, c.name as customer
      from public.credit_ledger l join public.customers c on c.id = l.customer_id
      where l.branch_id = v_branch and l.type = 'refund'
        and (l.session_id = p_session_id
          or (l.session_id is null and (l.created_at at time zone 'Asia/Manila')::date = v_day))
    )
    select case when not exists (select 1 from back) then '{}'::jsonb else jsonb_build_object(
      'utangBack', jsonb_build_object(
        'cash', (select coalesce(sum(b.cash_amount), 0) from back b),
        'list', coalesce((
          select jsonb_agg(x order by x.at)
          from (
            select b.id, b.created_at as at, b.customer, b.method,
              coalesce(b.cash_amount, b.amount) as amount, b.reference, b.user_name as by
            from back b order by b.seq limit 200
          ) x
        ), '[]'::jsonb)
      )
    ) end
  );
end;
$$;

create or replace function public.drawer_sales(p_session_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select private.drawer_sales(p_session_id) || private.drawer_utang_back(p_session_id); $$;

-- ---- The customer page: a request waiting to give money back --------------------------------------
create function private.credit_refund_pending(p_customer_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('amount', (r.after ->> 'amount')::numeric, 'method', r.after ->> 'method',
    'mine', r.requested_by = (select auth.uid()))
  from public.approval_requests r
  where r.type = 'credit_refund' and r.target_id = p_customer_id and r.status = 'pending'
    and r.branch_id = private.current_branch() and private.has_access()
  order by r.created_at
  limit 1;
$$;

create or replace function public.credit_customer(p_id uuid, p_before bigint default null, p_limit integer default 50)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select private.credit_customer(p_id, p_before, p_limit)
    || jsonb_build_object('refundPending', private.credit_refund_pending(p_id));
$$;

-- ---- The app's calls --------------------------------------------------------------------------------
create function public.give_credit_refund(p_id uuid, p_customer_id uuid, p_method text, p_amount numeric, p_reference text default null, p_device_tag text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.give_credit_refund(p_id, p_customer_id, p_method, p_amount, p_reference, p_device_tag); $$;
create function public.request_credit_refund(p_customer_id uuid, p_method text, p_reason text, p_device_tag text default null)
returns uuid language sql security invoker set search_path = ''
as $$ select private.request_credit_refund(p_customer_id, p_method, p_reason, p_device_tag); $$;

revoke execute on function
  private.credit_refund_post(public.customers, numeric, text, text, text, uuid, uuid),
  private.credit_refund_shown(public.credit_ledger, text)
  from public, anon, authenticated;
revoke execute on function private.give_credit_refund(uuid, uuid, text, numeric, text, text),
  private.request_credit_refund(uuid, text, text, text),
  private.drawer_utang_back(uuid), private.credit_refund_pending(uuid),
  public.give_credit_refund(uuid, uuid, text, numeric, text, text),
  public.request_credit_refund(uuid, text, text, text)
  from public, anon;
grant execute on function private.give_credit_refund(uuid, uuid, text, numeric, text, text),
  private.request_credit_refund(uuid, text, text, text),
  private.drawer_utang_back(uuid), private.credit_refund_pending(uuid),
  public.give_credit_refund(uuid, uuid, text, numeric, text, text),
  public.request_credit_refund(uuid, text, text, text)
  to authenticated;
