-- SYS-05, part B2 (the owner's decision of Jan 1, 2027): sending the waiting rows to Google Sheets.
-- A timer calls the `sheet-sync` server function every 5 minutes. The call carries a ticket that
-- works once and for two minutes, so the queue of pg_net never holds anything worth keeping. The
-- timer exists only after sheet_start(), run by hand once per project.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- ---- What is known about each Google file ------------------------------------------------------------------

-- A line that reached Google carries its own number in a hidden column. The server function looks
-- at it before it writes, so a sorted sheet stops the copy and is never written over.
alter table private.sheet_rows add column written boolean not null default false;

create table private.sheet_health (
  file_id smallint not null references private.sheet_files (id) on delete cascade,
  kind text not null check (kind in ('store', 'private')),
  -- Its tabs were made. From then on a missing tab was deleted by somebody.
  ready boolean not null default false,
  -- The last time everything was in order, also with nothing new to send.
  good_at timestamptz,
  -- Why the last try failed; null when it did not.
  problem text check (problem in ('no_key', 'key_refused', 'api_off', 'no_access', 'not_found', 'not_empty',
    'tab_missing', 'tab_renamed', 'lines_moved', 'google_down', 'refused', 'app_error')),
  primary key (file_id, kind)
);
insert into private.sheet_health (file_id, kind) select f.id, k from private.sheet_files f, unnest(array['store', 'private']) k;
alter table private.sheet_files drop column good_at;

-- One row: where the server function is, and the ticket of the call under way (only its hash).
create table private.sheet_timer (
  only_row boolean primary key default true check (only_row),
  url text not null,
  ticket bytea,
  ticket_until timestamptz
);

revoke all on private.sheet_health, private.sheet_timer from public, anon, authenticated, service_role;
alter table private.sheet_health enable row level security;
alter table private.sheet_timer enable row level security;

create function private.sheet_health_rows() returns trigger
language plpgsql set search_path = ''
as $$
begin
  insert into private.sheet_health (file_id, kind) values (new.id, 'store'), (new.id, 'private');
  return null;
end;
$$;
create trigger sheet_files_health after insert on private.sheet_files
  for each row execute function private.sheet_health_rows();

-- ---- The timer ------------------------------------------------------------------------------------------------

create function private.sheet_tick()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_ticket text;
  v_url text;
begin
  -- pg_cron keeps a line of every run for good: a week is enough.
  delete from cron.job_run_details d where d.end_time < now() - interval '7 days';
  if not exists (select 1 from private.sheet_files) then
    return;
  end if;
  perform private.sheet_refresh();
  v_ticket := encode(extensions.gen_random_bytes(32), 'hex');
  update private.sheet_timer t set ticket = extensions.digest(v_ticket, 'sha256'), ticket_until = now() + interval '2 minutes'
  returning t.url into v_url;
  if v_url is not null then
    perform net.http_post(url := v_url || '/functions/v1/sheet-sync', body := jsonb_build_object('ticket', v_ticket),
      timeout_milliseconds := 120000);
  end if;
end;
$$;

-- Run by hand in the SQL editor, once per project, with the project's own address.
create function private.sheet_start(p_url text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_url text := rtrim(btrim(p_url), '/');
begin
  if coalesce(v_url !~ '^(https://[a-z0-9]{20}\.supabase\.co|http://supabase_kong_[a-z]+:8000)$', true) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into private.sheet_timer (url) values (v_url)
  on conflict (only_row) do update set url = excluded.url, ticket = null, ticket_until = null;
  perform cron.schedule('sheet', '*/5 * * * *', 'select private.sheet_tick()');
end;
$$;

create function private.sheet_stop()
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'sheet';
  delete from private.sheet_timer;
end;
$$;

-- ---- The server function's calls ------------------------------------------------------------------------------

-- Takes the ticket (once) and answers what there is to do; null for a wrong, used or old ticket.
create function private.sheet_claim(p_ticket text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update private.sheet_timer t set ticket = null, ticket_until = null
  where t.ticket = extensions.digest(coalesce(p_ticket, ''), 'sha256') and t.ticket_until > now();
  if not found then
    return null;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'file', f.id, 'kind', h.kind, 'ready', h.ready,
      'spreadsheet', case h.kind when 'store' then f.store_id else f.private_id end,
      -- `last` is the lowest line that reached Google, 0 for none.
      'tabs', (select jsonb_agg(jsonb_build_object('tab', l.tab, 'name', l.name, 'columns', l.columns,
          'last', coalesce((select max(r.row_no) from private.sheet_rows r where r.file_id = f.id and r.tab = l.tab and r.written), 0)) order by l.tab)
        from private.sheet_layout() l where l.kind = h.kind)
    ) order by f.year desc, h.kind desc), '[]'::jsonb)
    from private.sheet_files f join private.sheet_health h on h.file_id = f.id
    where f.year = extract(year from private.manila_today())
      or (f.year = extract(year from private.manila_today()) - 1 and extract(month from private.manila_today()) <= 3)
  );
end;
$$;

drop function public.sheet_batch(integer);
drop function private.sheet_batch(integer);
-- What waits for one Google file, by tab and line. `new` is a line Google has not had yet.
create function private.sheet_batch(p_file integer, p_kind text, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('tab', b.tab, 'row', b.row_no, 'hash', b.hash, 'new', not b.written, 'cells', b.cells)
    order by b.tab, b.row_no), '[]'::jsonb)
  from (
    select r.tab, r.row_no, r.hash, r.written, r.cells
    from private.sheet_rows r
    where r.file_id = p_file and r.cells is not null
      and r.tab in (select l.tab from private.sheet_layout() l where l.kind = p_kind)
    order by r.tab, r.row_no limit least(greatest(p_limit, 1), 5000)
  ) b;
$$;

drop function public.sheet_sent(jsonb);
drop function private.sheet_sent(jsonb);
-- Google took these. A row that changed meanwhile has another hash and keeps waiting.
create function private.sheet_sent(p_file integer, p_rows jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.sheet_rows r set written = true, cells = case when r.hash = x.hash then null else r.cells end
  from jsonb_to_recordset(p_rows) as x (tab smallint, "row" integer, hash uuid)
  where r.file_id = p_file and r.tab = x.tab and r.row_no = x."row";
$$;

-- How one Google file went: null is in order. Its tabs exist once it was in order the first time.
create function private.sheet_report(p_file integer, p_kind text, p_problem text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.sheet_health h set problem = p_problem,
    good_at = case when p_problem is null then now() else h.good_at end
  where h.file_id = p_file and h.kind = p_kind;
$$;

create function private.sheet_ready(p_file integer, p_kind text)
returns void
language sql
security definer
set search_path = ''
as $$ update private.sheet_health h set ready = true where h.file_id = p_file and h.kind = p_kind $$;

create function public.sheet_claim(p_ticket text) returns jsonb language sql set search_path = ''
as $$ select private.sheet_claim(p_ticket) $$;
create function public.sheet_batch(p_file integer, p_kind text, p_limit integer default 2000) returns jsonb language sql stable set search_path = ''
as $$ select private.sheet_batch(p_file, p_kind, p_limit) $$;
create function public.sheet_sent(p_file integer, p_rows jsonb) returns void language sql set search_path = ''
as $$ select private.sheet_sent(p_file, p_rows) $$;
create function public.sheet_report(p_file integer, p_kind text, p_problem text default null) returns void language sql set search_path = ''
as $$ select private.sheet_report(p_file, p_kind, p_problem) $$;
create function public.sheet_ready(p_file integer, p_kind text) returns void language sql set search_path = ''
as $$ select private.sheet_ready(p_file, p_kind) $$;

-- ---- Who may call what -------------------------------------------------------------------------------------------

revoke execute on function private.sheet_health_rows(), private.sheet_tick(), private.sheet_start(text), private.sheet_stop(),
  private.sheet_claim(text), private.sheet_batch(integer, text, integer), private.sheet_sent(integer, jsonb),
  private.sheet_report(integer, text, text), private.sheet_ready(integer, text),
  public.sheet_claim(text), public.sheet_batch(integer, text, integer), public.sheet_sent(integer, jsonb),
  public.sheet_report(integer, text, text), public.sheet_ready(integer, text)
  from public, anon, authenticated, service_role;
grant execute on function
  private.sheet_claim(text), private.sheet_batch(integer, text, integer), private.sheet_sent(integer, jsonb),
  private.sheet_report(integer, text, text), private.sheet_ready(integer, text),
  public.sheet_claim(text), public.sheet_batch(integer, text, integer), public.sheet_sent(integer, jsonb),
  public.sheet_report(integer, text, text), public.sheet_ready(integer, text)
  to service_role;
