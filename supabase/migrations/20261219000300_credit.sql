-- Build step 12: utang (SRS CRED-01 to CRED-05, POS-04, POS-12, POS-13, SHIFT-03, SHIFT-04, REP-01,
-- APPR-01; the owner's decisions of Dec 7, 2026), behind the "Utang (credit)" switch, OFF by
-- default. With it off every function below answers as before.
--
--   Customers belong to the store. All roles add them; only the Owner edits them and sets the
--   limit (PHP 0 until set). Name, phone and address only (Data Privacy Act), read only through
--   the functions here, never as a table.
--   A sale may be paid part cash (or GCash/Maya) and part utang. Over the limit, staff need an
--   approval: used once, by who asked, up to the amount asked, within 24 hours. The Owner may
--   go over it. Utang needs the internet, because the limit is checked here.
--   credit_ledger is append-only; customers.balance is always its sum. Below 0 the store owes
--   the customer (they had paid before a void, return or correction).
--   Cash payments go into TODAY's open drawer, GCash and Maya carry their reference. Cash is whole
--   pesos when the store rounds cash: the last payment clears the centavos (exactly .50 up).
--   No due dates, interest or penalties.

-- ---- Tables ---------------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  branch_id text not null references public.branches (id),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  phone text check (phone ~ '^[0-9+() -]{7,20}$'),
  address text check (char_length(address) between 1 and 200),
  credit_limit numeric(12, 2) not null default 0 check (credit_limit between 0 and 1000000),
  balance numeric(12, 2) not null default 0,
  active boolean not null default true,
  created_by uuid not null references public.profiles (id),
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Two customers never share a name, so staff can't charge the wrong one.
create unique index customers_name_idx on public.customers (branch_id, lower(name));

create table public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  branch_id text not null references public.branches (id),
  customer_id uuid not null references public.customers (id),
  type text not null check (type in ('charge', 'payment', 'void', 'return', 'correction')),
  -- What the balance moves by: + owes more, - owes less.
  amount numeric(12, 2) not null check (amount <> 0),
  balance_after numeric(12, 2) not null,
  -- The sale behind it; none for a payment.
  sale_id uuid references public.sales (id),
  method text check (method in ('cash', 'gcash', 'maya')),
  reference text check (reference ~ '^[A-Z0-9-]{4,40}$'),
  account_id uuid references public.payment_accounts (id),
  account_label text,
  -- Cash handed over, and the drawer it went into.
  cash_amount numeric(12, 2) check (cash_amount > 0),
  session_id uuid references public.drawer_sessions (id),
  user_id uuid not null references public.profiles (id),
  user_name text not null,
  device_tag text check (device_tag ~ '^[A-Z0-9]{4}$'),
  created_at timestamptz not null default now(),
  check ((type = 'payment') = (method is not null)),
  check ((type = 'payment') = (sale_id is null)),
  check (type = 'correction' or (type = 'charge') = (amount > 0)),
  check ((method is not distinct from 'cash') = (cash_amount is not null)),
  check ((method is not distinct from 'cash') = (session_id is not null)),
  check (coalesce(method in ('gcash', 'maya'), false) = (reference is not null))
);
create index credit_ledger_customer_idx on public.credit_ledger (customer_id, seq desc);
create index credit_ledger_session_idx on public.credit_ledger (session_id) where session_id is not null;
create index credit_ledger_payments_idx on public.credit_ledger (branch_id, created_at) where type = 'payment';
create index credit_ledger_sale_idx on public.credit_ledger (sale_id) where sale_id is not null;
-- POS-13: one GCash or Maya transfer is recorded once, whoever types it first.
create unique index credit_ledger_reference_idx on public.credit_ledger (branch_id, method, reference) where reference is not null;

-- No grants: both are read and written only by the functions below.
revoke all on table public.customers, public.credit_ledger from public, anon, authenticated, service_role;
alter table public.customers enable row level security;
alter table public.credit_ledger enable row level security;

alter table public.sales
  add column customer_id uuid references public.customers (id),
  -- The name as it was.
  add column customer_name text,
  -- The over-limit approval this sale used up.
  add column credit_approval_id uuid unique references public.approval_requests (id),
  add constraint sales_customer_check check ((customer_id is null) = (customer_name is null));
create index sales_customer_idx on public.sales (customer_id) where customer_id is not null;

alter table public.sale_payments
  drop constraint sale_payments_method_check,
  add constraint sale_payments_method_check check (method in ('cash', 'gcash', 'maya', 'credit')),
  drop constraint sale_payments_check,
  add constraint sale_payments_check check ((method in ('gcash', 'maya')) = (reference is not null)),
  drop constraint sale_payments_check1,
  add constraint sale_payments_check1 check (method in ('gcash', 'maya') or account_id is null);

alter table public.returns
  drop constraint returns_refund_method_check,
  add constraint returns_refund_method_check check (refund_method in ('cash', 'gcash', 'maya', 'credit')),
  drop constraint returns_check2,
  add constraint returns_check2 check ((refund_method in ('gcash', 'maya')) = (refund_reference is not null));

alter table public.sale_corrections
  add column credit_change numeric(12, 2) not null default 0,
  add column customer_before text,
  add column customer_after text;

alter table public.approval_requests
  drop constraint approval_requests_type_check,
  add constraint approval_requests_type_check
    check (type in ('product_edit', 'stock_adjustment', 'stock_in_correction', 'sale_void',
      'sale_return', 'attendance_fix', 'stock_count', 'sale_correction', 'credit_over_limit')),
  drop constraint approval_requests_target_type_check,
  add constraint approval_requests_target_type_check
    check (target_type in ('product', 'stock_receipt', 'sale', 'attendance', 'stock_count', 'customer'));

-- ---- Helpers ----------------------------------------------------------------------------------
-- Someone signed in with access, and the switch on.
create function private.require_credit()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.has_access() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  if not private.feature_on(private.current_branch(), 'credit') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;
end;
$$;

-- One ledger row, and the balance with it. The customer's row is locked by the update.
create function private.credit_post(
  p_customer_id uuid, p_type text, p_amount numeric, p_sale_id uuid, p_device_tag text,
  p_id uuid default gen_random_uuid(), p_method text default null, p_reference text default null,
  p_account_id uuid default null, p_account_label text default null,
  p_cash numeric default null, p_session_id uuid default null
)
returns public.credit_ledger
language plpgsql
set search_path = ''
as $$
declare
  v_customer public.customers;
  v_row public.credit_ledger;
begin
  update public.customers c set balance = c.balance + p_amount, updated_at = now()
  where c.id = p_customer_id
  returning * into v_customer;
  insert into public.credit_ledger (
    id, branch_id, customer_id, type, amount, balance_after, sale_id, method, reference, account_id,
    account_label, cash_amount, session_id, user_id, user_name, device_tag
  )
  select p_id, v_customer.branch_id, v_customer.id, p_type, p_amount, v_customer.balance, p_sale_id,
    p_method, p_reference, p_account_id, p_account_label, p_cash, p_session_id, pr.id, pr.display_name,
    private.valid_device_tag(p_device_tag)
  from public.profiles pr where pr.id = (select auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;

-- What each customer owes by how old the sale is (CRED-05). A void, return or correction comes
-- off its own sale; payments cover the oldest sales first.
create function private.credit_aging(p_branch text, p_customer_id uuid default null)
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
    where l.branch_id = p_branch and l.type = 'payment'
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

-- Locks the customer and checks the limit. Returns the approval a sale over it uses up, if any.
create function private.credit_allowed(p_customer_id uuid, p_branch text, p_amount numeric)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  customer public.customers;
  approval uuid;
begin
  select * into customer from public.customers c
  where c.id = p_customer_id and c.branch_id = p_branch
  for update;
  if customer.id is null then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;
  if not customer.active then
    raise exception 'customer_inactive' using errcode = '22023';
  end if;
  if customer.balance + p_amount <= customer.credit_limit or private.is_owner() then
    return null;
  end if;
  select r.id into approval from public.approval_requests r
  where r.type = 'credit_over_limit' and r.target_id = customer.id and r.status = 'approved'
    and r.requested_by = (select auth.uid()) and r.decided_at > now() - interval '24 hours'
    and (r.after ->> 'amount')::numeric >= p_amount
    and not exists (select 1 from public.sales s where s.credit_approval_id = r.id)
  order by r.decided_at
  limit 1;
  if approval is null then
    raise exception 'over_limit' using errcode = 'P0001';
  end if;
  return approval;
end;
$$;

-- A GCash or Maya reference already on another sale (a corrected sale's copy has the ones that
-- still stand) or already on an utang payment (POS-13).
create function private.reference_on_credit(p_branch text, p_method text, p_reference text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.credit_ledger l
    where l.branch_id = p_branch and l.method = p_method and l.reference = p_reference
  );
$$;

-- ---- Customers (CRED-01) ------------------------------------------------------------------------
create function private.customer_name(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select private.catalog_text(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'), 80, true);
$$;

create function private.create_customer(
  p_name text, p_phone text, p_address text, p_credit_limit numeric default 0, p_device_tag text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.customers;
begin
  perform private.require_credit();
  -- Only the Owner sets a limit.
  if coalesce(p_credit_limit, 0) <> 0 and not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  insert into public.customers (branch_id, name, phone, address, credit_limit, created_by, created_by_name)
  select private.current_branch(), private.customer_name(p_name), private.catalog_text(p_phone, 20, false),
    private.catalog_text(p_address, 200, false), coalesce(p_credit_limit, 0), pr.id, pr.display_name
  from public.profiles pr where pr.id = (select auth.uid())
  returning * into v_row;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
  values (v_row.branch_id, 'customer.create', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'customer', v_row.id::text, jsonb_build_object('name', v_row.name, 'creditLimit', v_row.credit_limit));
  return v_row.id;
exception
  when unique_violation then
    raise exception 'name_taken' using errcode = '23505';
  when check_violation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = '22023';
end;
$$;

-- The Owner only. Phone and address are not copied into the audit log, only that they changed.
create function private.update_customer(
  p_id uuid, p_name text, p_phone text, p_address text, p_credit_limit numeric, p_active boolean,
  p_device_tag text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.customers;
  v_new public.customers;
begin
  if (select auth.uid()) is null or not private.is_owner() then
    raise exception 'This account has no access.' using errcode = '42501';
  end if;
  perform private.require_credit();
  if p_credit_limit is null or p_active is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_old from public.customers c
  where c.id = p_id and c.branch_id = private.current_branch() for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.customers c set name = private.customer_name(p_name),
    phone = private.catalog_text(p_phone, 20, false), address = private.catalog_text(p_address, 200, false),
    credit_limit = p_credit_limit, active = p_active, updated_at = now()
  where c.id = v_old.id
  returning * into v_new;
  insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, before, after)
  values (v_new.branch_id, 'customer.edit', (select auth.uid()), private.valid_device_tag(p_device_tag),
    'customer', v_new.id::text,
    jsonb_build_object('name', v_old.name, 'creditLimit', v_old.credit_limit, 'active', v_old.active),
    jsonb_build_object('name', v_new.name, 'creditLimit', v_new.credit_limit, 'active', v_new.active,
      'contactChanged', (v_old.phone, v_old.address) is distinct from (v_new.phone, v_new.address)));
exception
  when unique_violation then
    raise exception 'name_taken' using errcode = '23505';
  when check_violation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = '22023';
end;
$$;

-- Every customer with their aging, and for the caller: an over-limit request waiting or approved.
create function private.credit_customers()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.current_branch();
begin
  perform private.require_credit();
  return jsonb_build_object('customers', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'phone', c.phone, 'address', c.address, 'creditLimit', c.credit_limit,
      'balance', c.balance, 'active', c.active,
      'aging', jsonb_build_object('d30', coalesce(a.d30, 0), 'd60', coalesce(a.d60, 0),
        'd90', coalesce(a.d90, 0), 'over', coalesce(a.over, 0)),
      'pending', exists (
        select 1 from public.approval_requests r
        where r.type = 'credit_over_limit' and r.target_id = c.id and r.status = 'pending'
          and r.requested_by = (select auth.uid())
      ),
      'approved', (
        select max((r.after ->> 'amount')::numeric) from public.approval_requests r
        where r.type = 'credit_over_limit' and r.target_id = c.id and r.status = 'approved'
          and r.requested_by = (select auth.uid()) and r.decided_at > now() - interval '24 hours'
          and not exists (select 1 from public.sales s where s.credit_approval_id = r.id)
      )
    ) order by lower(c.name))
    from public.customers c
    left join private.credit_aging(v_branch) a on a.customer_id = c.id
    where c.branch_id = v_branch
  ), '[]'::jsonb));
end;
$$;

-- One customer and a page of the ledger, newest first (CRED-04).
create function private.credit_customer(p_id uuid, p_before bigint default null, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_customer public.customers;
  v_aging jsonb;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_rows jsonb;
  v_more boolean;
begin
  perform private.require_credit();
  select * into v_customer from public.customers c
  where c.id = p_id and c.branch_id = private.current_branch();
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select jsonb_build_object('d30', a.d30, 'd60', a.d60, 'd90', a.d90, 'over', a.over) into v_aging
  from private.credit_aging(v_customer.branch_id, v_customer.id) a;

  with picked as (
    select l.* from public.credit_ledger l
    where l.customer_id = v_customer.id and (p_before is null or l.seq < p_before)
    order by l.seq desc limit v_limit + 1
  ), numbered as (select p.*, row_number() over (order by p.seq desc) as n from picked p)
  select coalesce(jsonb_agg(jsonb_build_object(
      'seq', n.seq, 'at', n.created_at, 'type', n.type, 'amount', n.amount, 'balanceAfter', n.balance_after,
      'receiptNo', s.receipt_no,
      -- Staff open their own sales only.
      'saleId', case when private.is_owner() or s.salesperson_id = (select auth.uid()) then s.id end,
      'method', n.method, 'reference', n.reference, 'accountLabel', n.account_label, 'cash', n.cash_amount,
      'by', n.user_name
    ) order by n.seq desc) filter (where n.n <= v_limit), '[]'::jsonb), count(*) > v_limit
  into v_rows, v_more
  from numbered n left join public.sales s on s.id = n.sale_id;

  return jsonb_build_object(
    'customer', jsonb_build_object('id', v_customer.id, 'name', v_customer.name, 'phone', v_customer.phone,
      'address', v_customer.address, 'creditLimit', v_customer.credit_limit, 'balance', v_customer.balance,
      'active', v_customer.active,
      'aging', coalesce(v_aging, '{"d30": 0, "d60": 0, "d90": 0, "over": 0}'::jsonb)),
    'entries', v_rows, 'hasMore', v_more);
end;
$$;

-- REP-01: what is owed to the store, for the Owner's home.
create function private.credit_summary()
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
  perform private.require_credit();
  return jsonb_build_object(
    'total', (select coalesce(sum(c.balance) filter (where c.balance > 0), 0) from public.customers c where c.branch_id = v_branch),
    'customers', (select count(*) from public.customers c where c.branch_id = v_branch and c.balance > 0),
    'over90', (select coalesce(sum(a.over), 0) from private.credit_aging(v_branch) a)
  );
end;
$$;

-- ---- Payments (CRED-03) ---------------------------------------------------------------------------
-- p_id: the phone's own id for this payment, so sending it again after a lost answer takes it once.
-- p_amount: what the customer hands over. Returns what the acknowledgment shows.
-- Errors: feature_off, not_found, invalid_input, whole_pesos, payment_too_large, drawer_not_open,
-- duplicate_reference.
create function private.record_credit_payment(
  p_id uuid, p_customer_id uuid, p_method text, p_amount numeric, p_reference text default null,
  p_account_id uuid default null, p_device_tag text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branch text := private.current_branch();
  v_customer public.customers;
  v_row public.credit_ledger;
  v_round boolean;
  v_owed numeric(12, 2);
  v_ref text;
  v_session uuid;
  v_account public.payment_accounts;
begin
  perform private.require_credit();
  if p_id is null or p_amount is null or p_amount <= 0 or p_amount > 10000000 or p_amount <> round(p_amount, 2)
    or p_method is null or p_method not in ('cash', 'gcash', 'maya') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- The drawer before the customer, as everywhere else.
  if p_method = 'cash' then
    select d.id into v_session from public.drawer_sessions d
    where d.branch_id = v_branch and d.status = 'open' and d.business_date = private.manila_today()
    for update;
  end if;
  select * into v_customer from public.customers c
  where c.id = p_customer_id and c.branch_id = v_branch for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select * into v_row from public.credit_ledger l where l.id = p_id;
  if found then
    if v_row.customer_id <> v_customer.id or v_row.type <> 'payment' or v_row.user_id <> (select auth.uid()) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  else
    select b.round_cash into v_round from public.branches b where b.id = v_branch;
    v_owed := v_customer.balance;
    if p_method = 'cash' then
      -- Whole pesos; the last payment clears the centavos too.
      if v_round and p_amount = round(v_owed, 0) then
        null;
      elsif p_amount > v_owed then
        raise exception 'payment_too_large' using errcode = '22023';
      elsif v_round and p_amount <> trunc(p_amount) then
        raise exception 'whole_pesos' using errcode = '22023';
      else
        v_owed := p_amount;
      end if;
      if v_session is null then
        raise exception 'drawer_not_open' using errcode = 'P0001';
      end if;
      v_row := private.credit_post(v_customer.id, 'payment', -v_owed, null, p_device_tag, p_id, 'cash',
        null, null, null, p_amount, v_session);
    else
      v_ref := private.correction_reference(p_reference);
      if p_amount > v_owed then
        raise exception 'payment_too_large' using errcode = '22023';
      end if;
      if p_account_id is not null then
        select * into v_account from public.payment_accounts a
        where a.id = p_account_id and a.branch_id = v_branch and a.provider = p_method;
        if not found then
          raise exception 'not_found' using errcode = 'P0002';
        end if;
      end if;
      if private.reference_on_credit(v_branch, p_method, v_ref) or exists (
        select 1 from public.sale_payments p
        join public.sales s on s.id = p.sale_id and s.status <> 'corrected'
        where p.branch_id = v_branch and p.method = p_method and p.reference = v_ref
      ) then
        raise exception 'duplicate_reference' using errcode = 'P0001', detail = v_ref;
      end if;
      v_row := private.credit_post(v_customer.id, 'payment', -p_amount, null, p_device_tag, p_id, p_method,
        v_ref, v_account.id, v_account.label);
    end if;
    insert into public.audit_logs (branch_id, action, actor_id, device_tag, target_type, target_id, after)
    values (v_branch, 'credit.payment', (select auth.uid()), v_row.device_tag, 'customer', v_customer.id::text,
      jsonb_build_object('name', v_customer.name, 'method', p_method, 'paid', p_amount, 'reference', v_ref,
        'balanceBefore', v_customer.balance, 'balanceAfter', v_row.balance_after));
  end if;

  return jsonb_build_object(
    'id', v_row.id, 'at', v_row.created_at, 'customer', v_customer.name, 'method', v_row.method,
    'paid', -v_row.amount, 'cash', v_row.cash_amount, 'reference', v_row.reference,
    'before', v_row.balance_after - v_row.amount, 'after', v_row.balance_after, 'by', v_row.user_name);
exception
  when unique_violation then
    raise exception 'duplicate_reference' using errcode = 'P0001';
end;
$$;

-- ---- Over the limit (APPR-01): staff ask, for one sale ---------------------------------------------
create function private.request_credit_over_limit(
  p_customer_id uuid, p_amount numeric, p_total numeric, p_reason text, p_device_tag text default null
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
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 or p_amount <> round(p_amount, 2)
    or p_total is null or p_total < p_amount or p_total > 10000000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_customer from public.customers c
  where c.id = p_customer_id and c.branch_id = private.current_branch();
  if not found then
    raise exception 'customer_not_found' using errcode = 'P0002';
  end if;
  if not v_customer.active then
    raise exception 'customer_inactive' using errcode = '22023';
  end if;
  if v_customer.balance + p_amount <= v_customer.credit_limit then
    raise exception 'within_limit' using errcode = '22023';
  end if;
  begin
    insert into public.approval_requests
      (branch_id, type, target_type, target_id, before, after, reason, requested_by)
    values (v_customer.branch_id, 'credit_over_limit', 'customer', v_customer.id,
      jsonb_build_object('balance', v_customer.balance, 'creditLimit', v_customer.credit_limit),
      jsonb_build_object('customer', v_customer.name, 'amount', p_amount, 'total', p_total),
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

-- ---- The app's calls --------------------------------------------------------------------------------
create function public.create_customer(p_name text, p_phone text, p_address text, p_credit_limit numeric default 0, p_device_tag text default null)
returns uuid language sql security invoker set search_path = ''
as $$ select private.create_customer(p_name, p_phone, p_address, p_credit_limit, p_device_tag); $$;
create function public.update_customer(p_id uuid, p_name text, p_phone text, p_address text, p_credit_limit numeric, p_active boolean, p_device_tag text default null)
returns void language sql security invoker set search_path = ''
as $$ select private.update_customer(p_id, p_name, p_phone, p_address, p_credit_limit, p_active, p_device_tag); $$;
create function public.credit_customers()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.credit_customers(); $$;
create function public.credit_customer(p_id uuid, p_before bigint default null, p_limit integer default 50)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.credit_customer(p_id, p_before, p_limit); $$;
create function public.credit_summary()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.credit_summary(); $$;
create function public.record_credit_payment(p_id uuid, p_customer_id uuid, p_method text, p_amount numeric, p_reference text default null, p_account_id uuid default null, p_device_tag text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.record_credit_payment(p_id, p_customer_id, p_method, p_amount, p_reference, p_account_id, p_device_tag); $$;
create function public.request_credit_over_limit(p_customer_id uuid, p_amount numeric, p_total numeric, p_reason text, p_device_tag text default null)
returns uuid language sql security invoker set search_path = ''
as $$ select private.request_credit_over_limit(p_customer_id, p_amount, p_total, p_reason, p_device_tag); $$;

revoke execute on function private.require_credit(), private.customer_name(text),
  private.credit_post(uuid, text, numeric, uuid, text, uuid, text, text, uuid, text, numeric, uuid),
  private.credit_aging(text, uuid), private.credit_allowed(uuid, text, numeric),
  private.reference_on_credit(text, text, text)
  from public, anon, authenticated;
revoke execute on function private.create_customer(text, text, text, numeric, text),
  private.update_customer(uuid, text, text, text, numeric, boolean, text), private.credit_customers(),
  private.credit_customer(uuid, bigint, integer), private.credit_summary(),
  private.record_credit_payment(uuid, uuid, text, numeric, text, uuid, text),
  private.request_credit_over_limit(uuid, numeric, numeric, text, text),
  public.create_customer(text, text, text, numeric, text),
  public.update_customer(uuid, text, text, text, numeric, boolean, text), public.credit_customers(),
  public.credit_customer(uuid, bigint, integer), public.credit_summary(),
  public.record_credit_payment(uuid, uuid, text, numeric, text, uuid, text),
  public.request_credit_over_limit(uuid, numeric, numeric, text, text)
  from public, anon;
grant execute on function private.create_customer(text, text, text, numeric, text),
  private.update_customer(uuid, text, text, text, numeric, boolean, text), private.credit_customers(),
  private.credit_customer(uuid, bigint, integer), private.credit_summary(),
  private.record_credit_payment(uuid, uuid, text, numeric, text, uuid, text),
  private.request_credit_over_limit(uuid, numeric, numeric, text, text),
  public.create_customer(text, text, text, numeric, text),
  public.update_customer(uuid, text, text, text, numeric, boolean, text), public.credit_customers(),
  public.credit_customer(uuid, bigint, integer), public.credit_summary(),
  public.record_credit_payment(uuid, uuid, text, numeric, text, uuid, text),
  public.request_credit_over_limit(uuid, numeric, numeric, text, text)
  to authenticated;

-- ---- The functions below are as they were, plus utang ------------------------------------------------

-- POS-04: utang covers part or all of a sale, exact like GCash. POS-13: a corrected sale's
-- reference is free again, and one used for an utang payment is taken.
create or replace function private.complete_sale(p_sale jsonb, p_device_tag text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
      v_flags := v_flags || 'price_changed'::text;
    end if;

    -- POS-03: a preset discount, or a share of a deal, as the device gave it. POS-14: one that
    -- no longer matches is kept and flagged.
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
$$;

-- Utang is neither cash nor a transfer to send back: it comes off what the customer owes.
create or replace function private.void_amounts(p_sale_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'cash', coalesce(sum(p.amount) filter (where p.method = 'cash'), 0),
    'ewallet', coalesce(sum(p.amount) filter (where p.method in ('gcash', 'maya')), 0)
  ) || coalesce(
    jsonb_object_agg('credit', p.amount) filter (where p.method = 'credit'), '{}'::jsonb)
  from public.sale_payments p where p.sale_id = p_sale_id;
$$;

create or replace function private.apply_void(
  p_sale_id uuid,
  p_reason text,
  p_refund_reference text,
  p_device_tag text,
  p_request_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_tag text := private.valid_device_tag(p_device_tag);
  v_reason text := private.catalog_text(p_reason, 200, true);
  v_ref text := nullif(upper(regexp_replace(coalesce(p_refund_reference, ''), '\s', '', 'g')), '');
  v_name text := (select pr.display_name from public.profiles pr where pr.id = v_uid);
  v_sale public.sales;
  v_amounts jsonb;
  v_line record;
  v_stock numeric;
begin
  select * into v_sale from public.sales s
  where s.id = p_sale_id and s.branch_id = private.current_branch()
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform private.check_voidable(v_sale);

  v_amounts := private.void_amounts(v_sale.id);
  if (v_amounts ->> 'ewallet')::numeric > 0 then
    if v_ref is null then
      raise exception 'refund_reference_required' using errcode = '22023';
    end if;
    if v_ref !~ '^[A-Z0-9-]{4,40}$' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  else
    v_ref := null;
  end if;

  update public.sales s set
    status = 'voided', voided_at = now(), voided_by = v_uid, voided_by_name = v_name,
    void_reason = v_reason, void_refund_reference = v_ref, void_request_id = p_request_id
  where s.id = v_sale.id;

  -- Each line's stock comes back, at today's average cost.
  for v_line in
    select i.product_id, i.qty from public.sale_items i
    where i.sale_id = v_sale.id and i.product_id is not null
    order by i.line_no
  loop
    update public.products p set stock_qty = p.stock_qty + v_line.qty, updated_at = now()
    where p.id = v_line.product_id
    returning p.stock_qty into v_stock;
    insert into public.stock_movements
      (branch_id, product_id, type, qty_change, stock_after, unit_cost, ref_type, ref_id,
       user_id, user_name, device_tag, created_at)
    select v_sale.branch_id, v_line.product_id, 'void', v_line.qty, v_stock, c.cost_price,
      'sale', v_sale.id::text, v_uid, v_name, v_tag, now()
    from (select 1) one
    left join public.product_costs c on c.product_id = v_line.product_id;
  end loop;
  if v_amounts ? 'credit' then
    perform private.credit_post(v_sale.customer_id, 'void', -(v_amounts ->> 'credit')::numeric, v_sale.id, v_tag);
  end if;

  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  values (
    v_sale.branch_id, 'sale.void', v_uid, v_tag, 'sale', v_sale.id::text,
    jsonb_build_object(
      'receiptNo', v_sale.receipt_no, 'salesperson', v_sale.salesperson_name,
      'total', v_sale.total, 'cash', v_amounts -> 'cash', 'ewallet', v_amounts -> 'ewallet',
      'refundReference', v_ref, 'requestId', p_request_id
    ) || case when v_amounts ? 'credit'
      then jsonb_build_object('credit', v_amounts -> 'credit', 'customer', v_sale.customer_name) else '{}'::jsonb end,
    v_reason
  );
  return v_amounts || jsonb_build_object('refundReference', v_ref);
end;
$$;

-- A return may come off the utang: no cash, no reference, up to what the sale put on it.
create or replace function private.plan_return(
  p_sale public.sales,
  p_items jsonb,
  p_refund_method text,
  p_defective boolean
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_done jsonb := private.returned_lines(p_sale.id);
  v_window integer;
  v_round boolean;
  v_late boolean;
  v_item jsonb;
  v_line public.sale_items;
  v_qty numeric;
  v_left numeric;
  v_refund numeric(12, 2);
  v_total numeric(12, 2) := 0;
  v_out jsonb := '[]';
  v_seen integer[] := '{}';
  v_paid numeric(12, 2);
  v_back numeric(12, 2);
begin
  if p_sale.status <> 'completed' then
    raise exception 'sale_not_completed' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
    or jsonb_array_length(p_items) > 100
    or p_refund_method is null or p_refund_method not in ('cash', 'gcash', 'maya', 'credit') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' or jsonb_typeof(v_item -> 'lineNo') <> 'number'
      or jsonb_typeof(v_item -> 'qty') <> 'number'
      or coalesce(v_item ->> 'condition', '') not in ('stock', 'damaged') then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    select * into v_line from public.sale_items i
    where i.sale_id = p_sale.id and i.line_no = (v_item ->> 'lineNo')::integer;
    if not found or v_line.line_no = any (v_seen) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_seen := v_seen || v_line.line_no;
    v_qty := (v_item ->> 'qty')::numeric;
    -- Whole units, or up to 3 decimals for kg and L, like the sale.
    if v_qty <= 0 or v_qty <> round(v_qty, 3)
      or (v_line.unit not in ('kg', 'L') and v_qty <> trunc(v_qty)) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_left := v_line.qty - coalesce((v_done -> v_line.line_no::text ->> 'qty')::numeric, 0);
    if v_qty > v_left then
      raise exception 'return_qty' using errcode = '22023';
    end if;
    -- The last units get exactly what is left of the line, so rounding never adds up to more.
    v_refund := case when v_qty = v_left
      then v_line.line_total - coalesce((v_done -> v_line.line_no::text ->> 'refund')::numeric, 0)
      else round(v_line.line_total * v_qty / v_line.qty, 2) end;
    v_total := v_total + v_refund;
    v_out := v_out || jsonb_build_object(
      'lineNo', v_line.line_no, 'productId', v_line.product_id, 'name', v_line.name,
      'unit', v_line.unit, 'qty', v_qty, 'refund', v_refund,
      'condition', v_item ->> 'condition', 'unitCost', v_line.unit_cost
    );
  end loop;

  -- One method among those the sale was paid with, never more than was paid that way.
  select sum(p.amount) into v_paid from public.sale_payments p
  where p.sale_id = p_sale.id and p.method = p_refund_method;
  if v_paid is null then
    raise exception 'refund_method_invalid' using errcode = '22023';
  end if;
  select coalesce(sum(r.refund_amount), 0) into v_back from public.returns r
  where r.sale_id = p_sale.id and r.refund_method = p_refund_method;
  -- Cash: the drawer took the rounded amount, so allow up to that.
  if p_refund_method = 'cash' then
    v_back := v_back - 0.50;
  end if;
  if v_total > v_paid - v_back then
    raise exception 'refund_too_large' using errcode = '22023';
  end if;

  select b.return_window_days, b.round_cash into v_window, v_round
  from public.branches b where b.id = p_sale.branch_id;
  v_late := private.manila_today() - (p_sale.created_at at time zone 'Asia/Manila')::date > v_window;
  if v_late and not coalesce(p_defective, false) then
    raise exception 'return_window_passed' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', v_out, 'refund', v_total, 'late', v_late,
    'cashRefund', case when p_refund_method <> 'cash' then null
      when v_round then round(v_total, 0) else v_total end
  );
end;
$$;

create or replace function private.apply_return(
  p_sale_id uuid,
  p_items jsonb,
  p_refund_method text,
  p_refund_reference text,
  p_defective boolean,
  p_reason text,
  p_device_tag text,
  p_request_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_tag text := private.valid_device_tag(p_device_tag);
  v_reason text := private.catalog_text(p_reason, 200, true);
  v_ref text := nullif(upper(regexp_replace(coalesce(p_refund_reference, ''), '\s', '', 'g')), '');
  v_name text := (select pr.display_name from public.profiles pr where pr.id = v_uid);
  v_sale public.sales;
  v_plan jsonb;
  v_session uuid;
  v_item jsonb;
  v_stock numeric;
  v_id uuid;
begin
  select * into v_sale from public.sales s
  where s.id = p_sale_id and s.branch_id = private.current_branch()
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_plan := private.plan_return(v_sale, p_items, p_refund_method, p_defective);

  if p_refund_method = 'cash' then
    select d.id into v_session from public.drawer_sessions d
    where d.branch_id = v_sale.branch_id and d.status = 'open'
      and d.business_date = private.manila_today()
    for update;
    if v_session is null then
      raise exception 'drawer_not_open' using errcode = 'P0001';
    end if;
    v_ref := null;
  elsif p_refund_method = 'credit' then
    v_ref := null;
  else
    if v_ref is null then
      raise exception 'refund_reference_required' using errcode = '22023';
    end if;
    if v_ref !~ '^[A-Z0-9-]{4,40}$' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  end if;

  insert into public.returns
    (branch_id, sale_id, items, refund_amount, refund_method, cash_refund, refund_reference,
     session_id, defective, late, reason, approval_id, created_by, created_by_name, device_tag)
  values (
    v_sale.branch_id, v_sale.id, v_plan -> 'items', (v_plan ->> 'refund')::numeric,
    p_refund_method, (v_plan ->> 'cashRefund')::numeric, v_ref, v_session,
    coalesce(p_defective, false), (v_plan ->> 'late')::boolean, v_reason, p_request_id, v_uid,
    v_name, v_tag
  )
  returning id into v_id;

  -- "Back to stock" lines come back at today's average cost; damaged ones stay out of stock.
  for v_item in select * from jsonb_array_elements(v_plan -> 'items') loop
    if v_item ->> 'condition' = 'stock' and v_item ->> 'productId' is not null then
      update public.products p set stock_qty = p.stock_qty + (v_item ->> 'qty')::numeric,
        updated_at = now()
      where p.id = (v_item ->> 'productId')::uuid
      returning p.stock_qty into v_stock;
      insert into public.stock_movements
        (branch_id, product_id, type, qty_change, stock_after, unit_cost, ref_type, ref_id,
         user_id, user_name, device_tag, created_at)
      select v_sale.branch_id, (v_item ->> 'productId')::uuid, 'return',
        (v_item ->> 'qty')::numeric, v_stock, c.cost_price, 'sale', v_sale.id::text, v_uid,
        v_name, v_tag, now()
      from (select 1) one
      left join public.product_costs c on c.product_id = (v_item ->> 'productId')::uuid;
    end if;
  end loop;
  if p_refund_method = 'credit' and (v_plan ->> 'refund')::numeric > 0 then
    perform private.credit_post(v_sale.customer_id, 'return', -(v_plan ->> 'refund')::numeric, v_sale.id, v_tag);
  end if;

  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  values (
    v_sale.branch_id, 'sale.return', v_uid, v_tag, 'sale', v_sale.id::text,
    jsonb_build_object(
      'receiptNo', v_sale.receipt_no, 'salesperson', v_sale.salesperson_name,
      'items', v_plan -> 'items', 'refund', v_plan -> 'refund', 'method', p_refund_method,
      'cashRefund', v_plan -> 'cashRefund', 'refundReference', v_ref,
      'defective', coalesce(p_defective, false), 'late', v_plan -> 'late',
      'requestId', p_request_id, 'returnId', v_id
    ),
    v_reason
  );
  return v_plan || jsonb_build_object('id', v_id);
end;
$$;

create or replace function private.sale_shown(p_sale public.sales)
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
  ) || case when p_sale.customer_id is not null
    then jsonb_build_object('customer', p_sale.customer_name) else '{}'::jsonb end;
$$;

-- POS-12 with utang: the customer can be changed (customerId), the sale can turn out to be utang or
-- not, and the difference can go on or off it. No limit stops it: the Owner decides every
-- correction and sees by how much it goes over.
create or replace function private.plan_correction(p_sale public.sales, p_change jsonb)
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
  v_customer_id uuid := coalesce((p_change ->> 'customerId')::uuid, p_sale.customer_id);
  v_customer public.customers;
  v_old_credit numeric(12, 2);
  v_credit numeric(12, 2);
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
  if v_method is null or v_method not in ('cash', 'gcash', 'maya', 'credit') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_customer_id is not null then
    select * into v_customer from public.customers c
    where c.id = v_customer_id and c.branch_id = p_sale.branch_id;
    if not found then
      raise exception 'customer_not_found' using errcode = 'P0002';
    end if;
    if v_customer_id is distinct from p_sale.customer_id then
      if not private.feature_on(p_sale.branch_id, 'credit') then
        raise exception 'feature_off' using errcode = 'P0001';
      end if;
      if not v_customer.active then
        raise exception 'customer_inactive' using errcode = '22023';
      end if;
    end if;
  elsif v_method = 'credit' then
    raise exception 'customer_required' using errcode = '22023';
  end if;
  if v_method in ('gcash', 'maya') and v_how ->> 'accountId' is not null then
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
    elsif v_goods > 0 and v_method = 'credit' then
      v_new_pays := jsonb_build_array(jsonb_build_object('method', 'credit', 'amount', v_goods,
        'reference', null, 'accountId', null, 'accountLabel', null));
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
    if v_diff > 0 and v_method = 'credit' then
      -- One utang line per sale: added to the one there is.
      v_new_pays := (
        select coalesce(jsonb_agg(p) filter (where p ->> 'method' <> 'credit'), '[]')
          || jsonb_build_array(jsonb_build_object('method', 'credit',
            'amount', v_diff + coalesce(sum((p ->> 'amount')::numeric) filter (where p ->> 'method' = 'credit'), 0),
            'reference', null, 'accountId', null, 'accountLabel', null))
        from jsonb_array_elements(v_pays) p
      );
    elsif v_diff > 0 then
      v_ref := private.correction_reference(v_how ->> 'reference');
      v_new_pays := v_pays || jsonb_build_array(jsonb_build_object('method', v_method, 'amount', v_diff,
        'reference', v_ref, 'accountId', v_account.id, 'accountLabel', v_account.label));
    else
      v_left := -v_diff;
      v_back := case when v_method = 'credit' then 0 else -v_diff end;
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
  if v_ref is not null and (private.reference_on_credit(p_sale.branch_id, v_method, v_ref) or exists (
    select 1 from public.sale_payments p
    join public.sales o on o.id = p.sale_id and o.status <> 'corrected'
    where p.branch_id = p_sale.branch_id and p.method = v_method and p.reference = v_ref
      and (p.sale_id <> p_sale.id or not v_paid)
  )) then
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

  select coalesce(sum((n ->> 'amount')::numeric), 0) into v_credit
  from jsonb_array_elements(v_new_pays) n where n ->> 'method' = 'credit';
  select coalesce(sum(p.amount), 0) into v_old_credit
  from public.sale_payments p where p.sale_id = p_sale.id and p.method = 'credit';
  if v_credit = 0 and p_change ->> 'customerId' is not null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- With the switch off, an old utang sale can shrink but never grow.
  if v_credit > v_old_credit and not private.feature_on(p_sale.branch_id, 'credit') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;

  -- Nothing changed: not a correction.
  if v_customer_id is not distinct from p_sale.customer_id and (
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
  ) || case when v_old_credit = 0 and v_credit = 0 then '{}'::jsonb else jsonb_build_object('credit', jsonb_build_object(
    'before', v_old_credit, 'after', v_credit,
    'customerBefore', p_sale.customer_name,
    'customerId', case when v_credit > 0 then v_customer.id end,
    'customerAfter', case when v_credit > 0 then v_customer.name end,
    -- By how much the customer would be over their limit, when this adds to what they owe.
    'overLimit', case
      when v_credit > case when v_customer_id = p_sale.customer_id then v_old_credit else 0 end
      then greatest(0, v_customer.balance + v_credit - v_customer.credit_limit
        - case when v_customer_id = p_sale.customer_id then v_old_credit else 0 end)
      else 0 end
  )) end;
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'invalid_input' using errcode = '22023';
end;
$$;

create or replace function private.apply_correction(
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
  v_credit jsonb := p_plan -> 'credit';
  v_to uuid := (v_credit ->> 'customerId')::uuid;
begin
  select * into v_sale from public.sales s
  where s.id = p_sale_id and s.branch_id = private.current_branch()
  for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform private.check_correctable(v_sale);
  -- The request may be older than the switch: utang only grows or moves while it is on.
  if ((v_credit ->> 'after')::numeric > (v_credit ->> 'before')::numeric
      or v_to is distinct from v_sale.customer_id and v_to is not null)
    and not private.feature_on(v_sale.branch_id, 'credit') then
    raise exception 'feature_off' using errcode = 'P0001';
  end if;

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
  ) or exists (
    select 1 from jsonb_array_elements(p_plan -> 'payments') n
    where private.reference_on_credit(v_sale.branch_id, n ->> 'method', n ->> 'reference')
      and not exists (
        select 1 from public.sale_payments o
        where o.sale_id = v_sale.id and o.method = n ->> 'method' and o.reference = n ->> 'reference'
      )
  ) then
    raise exception 'duplicate_reference' using errcode = 'P0001';
  end if;

  insert into public.sales (
    id, branch_id, receipt_no, session_id, salesperson_id, salesperson_name, device_tag, subtotal,
    discount_total, rounding, total, vat_rate, vat_amount, made_offline, created_at, correction_of,
    customer_id, customer_name
  ) values (
    v_id, v_sale.branch_id, v_sale.receipt_no || '-C', v_sale.session_id, v_sale.salesperson_id,
    v_sale.salesperson_name, v_sale.device_tag, (p_plan ->> 'subtotal')::numeric,
    (p_plan ->> 'discountTotal')::numeric, (p_plan ->> 'rounding')::numeric, (p_plan ->> 'total')::numeric,
    v_sale.vat_rate, (p_plan ->> 'vatAmount')::numeric, v_sale.made_offline, v_sale.created_at, v_sale.id,
    v_to, case when v_to is not null then v_credit ->> 'customerAfter' end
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

  -- What the customer owes: the same one by the difference, or off the first and onto the other.
  if v_credit is not null then
    perform 1 from public.customers c where c.id in (v_sale.customer_id, v_to) order by c.id for update;
    if v_to is not distinct from v_sale.customer_id then
      if v_credit -> 'before' <> v_credit -> 'after' then
        perform private.credit_post(v_to, 'correction',
          (v_credit ->> 'after')::numeric - (v_credit ->> 'before')::numeric, v_id, v_tag);
      end if;
    else
      if (v_credit ->> 'before')::numeric > 0 then
        perform private.credit_post(v_sale.customer_id, 'correction', -(v_credit ->> 'before')::numeric, v_id, v_tag);
      end if;
      if (v_credit ->> 'after')::numeric > 0 then
        perform private.credit_post(v_to, 'correction', (v_credit ->> 'after')::numeric, v_id, v_tag);
      end if;
    end if;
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
    ewallet_changes, items, reason, approval_id, created_by, created_by_name, device_tag,
    credit_change, customer_before, customer_after
  ) values (
    v_sale.branch_id, v_sale.id, v_id, v_session, v_sale.total, (p_plan ->> 'total')::numeric, v_cash,
    v_ewallet, v_items, v_reason, p_request_id, v_uid, v_name, v_tag,
    coalesce((v_credit ->> 'after')::numeric - (v_credit ->> 'before')::numeric, 0),
    v_credit ->> 'customerBefore', v_credit ->> 'customerAfter'
  );
  insert into public.audit_logs
    (branch_id, action, actor_id, device_tag, target_type, target_id, after, reason)
  values (
    v_sale.branch_id, 'sale.correct', v_uid, v_tag, 'sale', v_sale.id::text,
    jsonb_build_object(
      'receiptNo', v_sale.receipt_no, 'newReceiptNo', v_sale.receipt_no || '-C', 'newSaleId', v_id,
      'salesperson', v_sale.salesperson_name, 'totalBefore', v_sale.total, 'totalAfter', p_plan -> 'total',
      'cash', p_plan -> 'cashChange', 'ewallet', v_ewallet, 'items', v_items, 'requestId', p_request_id
    ) || case when v_credit is null then '{}'::jsonb else jsonb_build_object('credit', v_credit - 'customerId') end,
    v_reason
  );
  return v_id;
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
  elsif p_request.type = 'credit_over_limit' then
    -- Approving writes nothing: the sale uses it (private.credit_allowed).
    if not exists (select 1 from public.customers c where c.id = p_request.target_id and c.active)
      or not private.feature_on(p_request.branch_id, 'credit') then
      raise exception 'request_outdated' using errcode = '22023';
    end if;
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end;
$$;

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
        when 'customer' then 'utang for ' || (p_request.after ->> 'customer')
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
      when 'customer' then '{}'::jsonb
      else jsonb_build_object('products', (
        select coalesce(jsonb_object_agg(l ->> 'product_id', jsonb_build_object('name', l -> 'name', 'unit', l -> 'unit')), '{}')
        from jsonb_array_elements(private.receipt_lines_named(p_request.target_id)) l
      ))
    end,
    case when p_action = 'approval.request' then p_request.reason else p_request.owner_note end;
$$;

-- SHIFT-03: cash paid for utang is in the drawer it was paid into.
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
        select sum(l.cash_amount) from public.credit_ledger l where l.session_id = s.id
      ), 0)
  from public.drawer_sessions s
  where s.id = p_session_id;
$$;

-- SHIFT-04: the utang collected, by cash into this drawer and by GCash and Maya the same day.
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
    'customer', case when v_sale.customer_id is not null
      then jsonb_build_object('id', v_sale.customer_id, 'name', v_sale.customer_name) end,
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
