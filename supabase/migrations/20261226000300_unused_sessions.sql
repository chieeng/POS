-- SEC-13 (the owner's decision of Dec 26, 2026): a phone not used for 7 days is signed out. The
-- database decides, so the phone can't extend its own sign-in: the time of last use is kept
-- here, and a session past the limit can't renew it.
--
-- "Used" is the app's own stamp on `devices` (SYS-02): when it opens, then every 4 minutes while
-- it is open, visible and unlocked. Before the first stamp, the time of the sign-in counts.

create table private.session_use (
  session_id uuid primary key,
  user_id uuid not null,
  last_used_at timestamptz not null default now()
);
create index session_use_last_used_at_idx on private.session_use (last_used_at);
alter table private.session_use enable row level security;
revoke all on private.session_use from public, anon, authenticated;

-- Everyone signed in now starts with a full 7 days: this change signs nobody out.
insert into private.session_use (session_id, user_id)
select s.id, s.user_id from auth.sessions s;

-- Whether a session exists and was used in the last 7 days; null when there is no such session.
create function private.session_in_use(p_user_id uuid, p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(u.last_used_at, s.created_at, now()) > now() - interval '7 days'
  from auth.sessions s
  left join private.session_use u on u.session_id = s.id
  where s.id = p_session_id and s.user_id = p_user_id;
$$;

-- The token's session still exists ("Sign out everywhere" and deactivation delete it) and was
-- used in the last 7 days. Every access check starts here.
create or replace function private.session_is_live()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.session_in_use(
    (select auth.uid()), nullif((select auth.jwt()) ->> 'session_id', '')::uuid
  ), false);
$$;

create function private.session_unused()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not coalesce(private.session_in_use(
    (select auth.uid()), nullif((select auth.jwt()) ->> 'session_id', '')::uuid
  ), true);
$$;

-- For the app: tells "signed out after 7 days without use" from "no access".
create function public.session_unused()
returns boolean
language sql
stable
set search_path = ''
as $$ select private.session_unused(); $$;

-- For the admin-users Edge Function, which acts as the service role.
create function public.admin_session_in_use(p_user_id uuid, p_session_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$ select coalesce(private.session_in_use(p_user_id, p_session_id), false); $$;

-- After, not before: the policies on `devices` have then passed, so an unused session never
-- gets here. A row left out for 30 days is dropped; its session's sign-in is older still.
create function private.stamp_session_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
begin
  if v_session is not null and private.session_is_live() then
    insert into private.session_use (session_id, user_id)
    values (v_session, (select auth.uid()))
    on conflict (session_id) do update set last_used_at = now();
    delete from private.session_use u where u.last_used_at < now() - interval '30 days';
  end if;
  return null;
end;
$$;

create trigger devices_stamp_session_use
after insert or update on public.devices
for each statement execute function private.stamp_session_use();

revoke execute on function
  private.session_in_use(uuid, uuid),
  private.session_unused(),
  private.stamp_session_use(),
  public.session_unused(),
  public.admin_session_in_use(uuid, uuid)
from public, anon, authenticated;
grant execute on function private.session_unused(), public.session_unused() to authenticated;
grant execute on function
  private.session_in_use(uuid, uuid),
  public.admin_session_in_use(uuid, uuid)
to service_role;

-- A user still reads their own row when deactivated or before the second step, but not with an
-- unused session. The app, older versions too, then signs out.
alter policy profiles_select_own on public.profiles
  using (id = (select auth.uid()) and not (select private.session_unused()));
