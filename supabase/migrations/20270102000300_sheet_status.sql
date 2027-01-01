-- SYS-05, part B3: what Settings says about the Google Sheet. For the Admin only.

-- A newly connected file has an hour too before it counts as stopped.
alter table private.sheet_files add column connected_at timestamptz not null default now();

-- The Google folder with the files of every year. Only its id is kept, so the app can open nothing
-- but a folder at Google.
create table private.sheet_folders (
  branch_id text primary key references public.branches (id),
  folder text not null check (folder ~ '^[A-Za-z0-9_-]{10,100}$')
);
revoke all on private.sheet_folders from public, anon, authenticated, service_role;
alter table private.sheet_folders enable row level security;

-- Run by hand in the SQL editor, once: takes the folder's link.
create function private.sheet_folder(p_branch text, p_link text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_folder text := substring(btrim(p_link) from '^https://drive\.google\.com/drive/(?:u/\d+/)?folders/([A-Za-z0-9_-]{10,100})(?:[?#/].*)?$');
begin
  if v_folder is null or not exists (select 1 from public.branches b where b.id = p_branch) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into private.sheet_folders (branch_id, folder) values (p_branch, v_folder)
  on conflict (branch_id) do update set folder = excluded.folder;
end;
$$;

-- `goodAt` is the older of the two files' last good times; `missing` the year whose files are not
-- there yet. Stopped: a file that is still followed had no good update for an hour.
create function private.sheet_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_branch text := private.current_branch();
  v_today date := private.manila_today();
  v_year integer := extract(year from v_today);
  v_newest private.sheet_files;
begin
  if not coalesce(private.is_owner(), false) then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  select * into v_newest from private.sheet_files f where f.branch_id = v_branch and f.year <= v_year order by f.year desc limit 1;
  if v_newest.id is null then
    return jsonb_build_object('connected', false);
  end if;
  return jsonb_build_object(
    'connected', true,
    'folder', (select s.folder from private.sheet_folders s where s.branch_id = v_branch),
    'goodAt', (select case when count(h.good_at) = 2 then min(h.good_at) end from private.sheet_health h where h.file_id = v_newest.id),
    'stopped', exists (
      select 1 from private.sheet_files f join private.sheet_health h on h.file_id = f.id
      where f.branch_id = v_branch and (f.year = v_year or (f.year = v_year - 1 and extract(month from v_today) <= 3))
        and coalesce(h.good_at, f.connected_at) < now() - interval '1 hour'
    ),
    'missing', case when v_newest.year < v_year then v_year end
  );
end;
$$;

create function public.sheet_status()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$ select private.sheet_status() $$;

revoke execute on function private.sheet_folder(text, text), private.sheet_status(), public.sheet_status()
  from public, anon, authenticated, service_role;
grant execute on function private.sheet_status(), public.sheet_status() to authenticated;
