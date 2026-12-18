-- Nightly server backups: taken when a household has changed, thirty kept,
-- read only by the household's own members, and the contents are what the app
-- loads, so the app's restore can use them as they are.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/schema.sql
--   psql -v ON_ERROR_STOP=1 -f tests/server-backups.sql
do $$
declare
  owner_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  hid uuid;
  other_hid uuid;
  code text;
  n int;
  bid bigint;
  first_id bigint;
  payload jsonb;
  live jsonb;
  checks int := 0;
  entry jsonb := '{"id":"b1","desc":"Rent","type":"expense","amount":165000,"startDate":"2026-01-01","repeats":true,"recurEvery":1,"recurUnit":"month"}';
begin
  insert into auth.users (id, email) values
    (owner_id, 'bk-owner@example.com'), (viewer_id, 'bk-viewer@example.com'), (other_id, 'bk-other@example.com');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  hid := create_household('Backups');
  perform save_household(jsonb_build_object('schemaVersion', 10, 'entries', jsonb_build_array(entry), 'currency', 'CAD'));
  code := create_invite();
  perform set_config('request.jwt.claim.sub', viewer_id::text, true);
  perform join_household(code, 'Viewer');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  update household_members set role = 'viewer' where user_id = viewer_id;
  perform set_config('request.jwt.claim.sub', other_id::text, true);
  other_hid := create_household('Other');

  -- ── The nightly run takes one per changed household, then none ────────────
  n := cf_snapshot_households();
  if (select count(*) from household_backups where household_id = hid) <> 1 then
    raise exception 'server-backups: the first nightly run took % for the household', (select count(*) from household_backups where household_id = hid);
  end if;
  n := cf_snapshot_households();
  if n <> 0 then raise exception 'server-backups: a second run with nothing changed took %', n; end if;
  checks := checks + 1;

  -- ── A save since the last one means another ───────────────────────────────
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform save_household(jsonb_build_object('schemaVersion', 10, 'entries', jsonb_build_array(entry, jsonb_set(entry, '{id}', '"b2"')), 'currency', 'CAD'));
  -- One transaction: now() has not moved, so move the save's stamp by hand.
  update household_settings set updated_at = updated_at + interval '1 minute' where household_id = hid;
  n := cf_snapshot_households();
  if n <> 1 or (select count(*) from household_backups where household_id = hid) <> 2 then
    raise exception 'server-backups: a changed household was not backed up again (took %)', n;
  end if;
  checks := checks + 1;

  -- ── Members list their own household's, newest first ──────────────────────
  if (select count(*) from list_server_backups()) <> 2
     or (select entry_count from list_server_backups() limit 1) <> 2 then
    raise exception 'server-backups: the owner''s list is wrong: %', (select jsonb_agg(l) from list_server_backups() l);
  end if;
  perform set_config('request.jwt.claim.sub', viewer_id::text, true);
  if (select count(*) from list_server_backups()) <> 2 then
    raise exception 'server-backups: a view-only member cannot see the backups';
  end if;
  perform set_config('request.jwt.claim.sub', other_id::text, true);
  if exists (select 1 from list_server_backups() l join household_backups b on b.id = l.id where b.household_id = hid) then
    raise exception 'server-backups: another household listed these backups';
  end if;
  checks := checks + 1;

  -- ── The contents are the household as the app loads it ────────────────────
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  bid := (select id from list_server_backups() limit 1);
  payload := get_server_backup(bid);
  live := load_household(false)->'data';
  if payload->'entries' is distinct from live->'entries' or payload->>'currency' <> 'CAD'
     or (payload->>'schemaVersion')::int <> 10 or payload->>'exportedAt' is null then
    raise exception 'server-backups: the backup is not what load_household gives: %', payload;
  end if;
  perform set_config('request.jwt.claim.sub', other_id::text, true);
  if get_server_backup(bid) is not null then
    raise exception 'server-backups: another household read a backup by its id';
  end if;
  checks := checks + 1;

  -- ── Back up now: an editor can, a viewer cannot, and not twice a minute ───
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  if take_server_backup() is null then raise exception 'server-backups: back up now took nothing'; end if;
  begin
    perform take_server_backup();
    raise exception 'server-backups: two manual backups within a minute';
  exception when sqlstate '55P03' then null;
  end;
  perform set_config('request.jwt.claim.sub', viewer_id::text, true);
  begin
    perform take_server_backup();
    raise exception 'server-backups: a view-only member took a backup';
  exception when sqlstate '42501' then null;
  end;
  checks := checks + 1;

  -- ── Thirty kept: the oldest go ────────────────────────────────────────────
  first_id := (select min(id) from household_backups where household_id = hid);
  for i in 1..35 loop
    perform cf_snapshot_household(hid, 'nightly');
  end loop;
  if (select count(*) from household_backups where household_id = hid) <> cf_backup_keep() then
    raise exception 'server-backups: % kept, wanted %', (select count(*) from household_backups where household_id = hid), cf_backup_keep();
  end if;
  if exists (select 1 from household_backups where id = first_id) then
    raise exception 'server-backups: the oldest backup was kept over a newer one';
  end if;
  checks := checks + 1;

  -- ── Not reachable from outside; gone with the household ───────────────────
  if has_function_privilege('authenticated', 'cf_snapshot_households()', 'execute')
     or has_function_privilege('authenticated', 'cf_household_payload(uuid, boolean)', 'execute')
     or has_function_privilege('anon', 'list_server_backups()', 'execute') then
    raise exception 'server-backups: an internal function is callable by a client';
  end if;
  delete from households where id = hid;
  if exists (select 1 from household_backups where household_id = hid) then
    raise exception 'server-backups: backups outlived their household';
  end if;
  checks := checks + 1;

  raise notice 'server-backups: % checks passed', checks;
end $$;
