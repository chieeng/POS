-- SYS-05 in Settings: when the Google Sheet was last updated, whether it stopped, and the folder.
begin;
select * from no_plan();
select tests.fixture();
create temp table t as select private.manila_today() as today, extract(year from private.manila_today())::int as year;
create function pg_temp.status(p_who text default 'owner') returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.as(p_who);
  v := public.sheet_status();
  perform tests.as_admin();
  return v;
end $$;
create function pg_temp.branch() returns text language sql as $$ select branch_id from public.profiles where id = tests.uid('owner') $$;
create function pg_temp.error(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'ok'; exception when others then return sqlerrm; end $$;
create function pg_temp.good(p_year int, p_kind text, p_at timestamptz) returns void language sql as $$
  update private.sheet_health h set good_at = p_at from private.sheet_files f where f.id = h.file_id and f.year = p_year and h.kind = p_kind $$;

select is(tests.run(who, 'select public.sheet_status()'), '42501', who || ' cannot see it')
from unnest(array['anon', 'no_profile', 'deactivated', 'owner_aal1', 'viewer', 'sales', 'special']) who;
select is(pg_temp.status(), '{"connected": false}'::jsonb, 'not connected: nothing else');

select private.sheet_connect(pg_temp.branch(), (select year from t), 'STOREFILE000000000000000', 'PRIVATEFILE0000000000000');
select is(pg_temp.status(), '{"connected": true, "folder": null, "goodAt": null, "stopped": false, "missing": null}'::jsonb, 'just connected');
select is(pg_temp.status('other_owner'), '{"connected": false}'::jsonb, 'another store has its own');

select pg_temp.good((select year from t), 'store', now());
select pg_temp.good((select year from t), 'private', now() - interval '59 minutes');
select is((pg_temp.status() ->> 'goodAt')::timestamptz, now() - interval '59 minutes', 'the older time of the two files');
select is(pg_temp.status() ->> 'stopped', 'false', 'under an hour is fine');
select pg_temp.good((select year from t), 'private', now() - interval '61 minutes');
select is(pg_temp.status() ->> 'stopped', 'true', 'an hour without a good update: stopped');
select pg_temp.good((select year from t), 'private', null);
select is(pg_temp.status() ->> 'stopped', 'false', 'a file that just got connected has an hour too');
update private.sheet_files set connected_at = now() - interval '2 hours';
select is(pg_temp.status() ->> 'stopped', 'true', 'and is stopped after it');
select is(pg_temp.status() -> 'goodAt', 'null'::jsonb, 'with no time to show');
select pg_temp.good((select year from t), 'private', now());

-- A new year without its two files.
update private.sheet_files set year = year - 1;
select is(pg_temp.status() ->> 'missing', (select year::text from t), 'the files of this year are missing');
select is(pg_temp.status() ->> 'stopped', 'false', 'which is not the same as stopped');
update private.sheet_health set good_at = now() - interval '100 days';
select is(pg_temp.status() ->> 'stopped', (select (extract(month from today) <= 3)::text from t), 'last year counts only while it is still followed');

-- The folder.
select is(pg_temp.error(format('select private.sheet_folder(%L, %L)', pg_temp.branch(), x)), 'invalid_input', 'not a folder: ' || coalesce(x, 'nothing'))
from unnest(array['javascript:alert(1)', 'https://evil.example/drive/folders/FOLDER00000000000000000', 'https://docs.google.com/spreadsheets/d/STOREFILE000000000000000/edit', '', null]) x;
select is(pg_temp.error($$select private.sheet_folder('nowhere', 'https://drive.google.com/drive/folders/FOLDER00000000000000000')$$), 'invalid_input', 'no such store');
select private.sheet_folder(pg_temp.branch(), x) from unnest(array['https://drive.google.com/drive/folders/OLDFOLDER000000000000000', ' https://drive.google.com/drive/u/0/folders/FOLDER00000000000000000?usp=sharing ']) x;
select is(pg_temp.status() ->> 'folder', 'FOLDER00000000000000000', 'its id, from the whole link');
select is(tests.run(who, sql), '42501', who || ' cannot: ' || sql)
from unnest(array['anon', 'sales', 'viewer', 'owner']) who,
  unnest(array['select * from private.sheet_folders', $$select private.sheet_folder('x', 'y')$$]) sql;

select * from finish();
rollback;
