-- NFR-04 (the owner's decision of Dec 26, 2026): a limit per person per Manila day on the
-- records that a signed-in person can add, far above what normal work reaches, so that one
-- account can't fill the database.
--
-- Counted after each insert, by the signed-in person. Work without a signed-in person (the
-- service role, migrations, a restore) is not counted. Past the limit the whole call fails with
-- HTTP 429 and `daily_limit`: the phone's outbox keeps the entry and tries again, so an offline
-- sale is never lost.

create table private.daily_counts (
  user_id uuid not null,
  kind text not null,
  day date not null,
  count integer not null,
  primary key (user_id, kind)
);
alter table private.daily_counts enable row level security;
revoke all on private.daily_counts from public, anon, authenticated;

create function private.count_for_today(p_kind text, p_added integer, p_limit integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_count integer;
begin
  if v_uid is null or p_added = 0 then
    return;
  end if;
  insert into private.daily_counts as c (user_id, kind, day, count)
  values (v_uid, p_kind, private.manila_today(), p_added)
  on conflict (user_id, kind) do update set
    count = case when c.day = excluded.day then c.count else 0 end + excluded.count,
    day = excluded.day
  returning c.count into v_count;
  if v_count > p_limit then
    raise exception 'daily_limit' using errcode = 'PT429', detail = p_kind;
  end if;
end;
$$;

-- One statement is counted once, whatever its number of rows.
create function private.limit_per_day()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_added integer;
  v_unsent integer;
begin
  select count(*) into v_added from added;
  perform private.count_for_today(tg_table_name, v_added, tg_argv[0]::integer);
  -- A refused entry sent to the audit log carries the whole entry (up to 20 KB).
  if tg_table_name = 'audit_logs' then
    select count(*) into v_unsent from added where action = 'outbox.rejected';
    perform private.count_for_today('unsent', v_unsent, 200);
  end if;
  return null;
end;
$$;

revoke execute on function
  private.count_for_today(text, integer, integer),
  private.limit_per_day()
from public, anon, authenticated;

-- Nearly every other record is written together with an audit entry, so that limit covers it.
create trigger sales_limit_per_day
after insert on public.sales
referencing new table as added
for each statement execute function private.limit_per_day('2000');

create trigger stock_movements_limit_per_day
after insert on public.stock_movements
referencing new table as added
for each statement execute function private.limit_per_day('20000');

create trigger stock_receipt_items_limit_per_day
after insert on public.stock_receipt_items
referencing new table as added
for each statement execute function private.limit_per_day('20000');

create trigger stock_count_items_limit_per_day
after insert on public.stock_count_items
referencing new table as added
for each statement execute function private.limit_per_day('20000');

create trigger approval_requests_limit_per_day
after insert on public.approval_requests
referencing new table as added
for each statement execute function private.limit_per_day('500');

create trigger audit_logs_limit_per_day
after insert on public.audit_logs
referencing new table as added
for each statement execute function private.limit_per_day('5000');

create trigger devices_limit_per_day
after insert on public.devices
referencing new table as added
for each statement execute function private.limit_per_day('50');
