-- The push-notification schedule: what save_notification_schedule stores, read
-- back the way the send-notifications Edge Function reads it.
--
-- Two things this pins:
--   * The bills inside a digest are rows in notification_schedule_items, keyed
--     to their parent row. The function used to select a jsonb `items` column
--     that no longer existed, so every send failed and nothing caught it.
--   * The click URL is held to a relative path inside the app. The service
--     worker opens it, and any editor in the household can write it.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/schema.sql
--   psql -v ON_ERROR_STOP=1 -f tests/notification-schedule.sql
do $$
declare
  uid uuid := gen_random_uuid();
  hid uuid;
  n int;
  checks int := 0;
  got text;
begin
  insert into auth.users (id, email) values (uid, 'notify@example.com');
  perform set_config('request.jwt.claim.sub', uid::text, true);
  hid := create_household('Notify');

  n := save_notification_schedule(jsonb_build_array(
    jsonb_build_object('for_date', '2026-09-03', 'kind', 'bills_due', 'title', '2 bills due today',
      'url', './#budget',
      'items', jsonb_build_array(
        jsonb_build_object('id', 'e1-2026-8-3', 'desc', 'Rent', 'cents', 165000),
        jsonb_build_object('id', 'e2-2026-8-3', 'desc', 'Phone', 'cents', 5500))),
    jsonb_build_object('for_date', '2026-09-04', 'kind', 'low_balance', 'url', 'https://evil.example/login'),
    jsonb_build_object('for_date', '2026-09-05', 'kind', 'low_balance', 'occurrence_id', 'x', 'url', '//evil.example'),
    jsonb_build_object('for_date', '2026-09-06', 'kind', 'low_balance', 'occurrence_id', 'y', 'url', 'javascript:alert(1)')));
  if n <> 4 then raise exception 'notification-schedule: expected 4 rows saved, got %', n; end if;
  checks := checks + 1;

  -- What the Edge Function embeds: the digest's bills, in order.
  select string_agg(i.description || '=' || i.cents::text || '@' || i.entry_id, ',' order by i.seq) into got
    from notification_schedule_items i
   where i.household_id = hid and i.for_date = '2026-09-03' and i.kind = 'bills_due';
  if got is distinct from 'Rent=165000.00@e1-2026-8-3,Phone=5500.00@e2-2026-8-3' then
    raise exception 'notification-schedule: digest items came back as %', got;
  end if;
  checks := checks + 1;

  if (select url from notification_schedule where household_id = hid and for_date = '2026-09-03') <> './#budget' then
    raise exception 'notification-schedule: an in-app URL was not kept';
  end if;
  checks := checks + 1;

  select string_agg(distinct url, ',') into got from notification_schedule
   where household_id = hid and for_date between '2026-09-04' and '2026-09-06';
  if got is distinct from './' then
    raise exception 'notification-schedule: an off-site click URL was stored: %', got;
  end if;
  checks := checks + 1;

  -- The items table is not reachable by the client roles row-by-row.
  if not (select relrowsecurity from pg_class where oid = 'notification_schedule_items'::regclass) then
    raise exception 'notification-schedule: notification_schedule_items has no row level security';
  end if;
  checks := checks + 1;

  -- Snoozes: written by notification-snooze, one per device and reminder, and
  -- gone with the device. Not reachable by the client roles at all.
  insert into push_subscriptions (endpoint, household_id, user_id, p256dh, auth, timezone, notify_hour)
    values ('https://push.example/snooze-test', hid, uid, 'p', 'a', 'UTC', 8);
  insert into notification_snoozes (endpoint, for_date, kind, occurrence_id, remind_at)
    values ('https://push.example/snooze-test', '2026-09-03', 'bills_due', '', now() + interval '3 hours');
  insert into notification_snoozes (endpoint, for_date, kind, occurrence_id, remind_at)
    values ('https://push.example/snooze-test', '2026-09-03', 'bills_due', '', now() + interval '6 hours')
    on conflict (endpoint, for_date, kind, occurrence_id) do update set remind_at = excluded.remind_at;
  if (select count(*) from notification_snoozes where endpoint = 'https://push.example/snooze-test') <> 1 then
    raise exception 'notification-schedule: snoozing twice made two rows';
  end if;
  checks := checks + 1;
  begin
    insert into notification_snoozes (endpoint, for_date, kind, remind_at)
      values ('https://push.example/no-such-device', '2026-09-03', 'bills_due', now());
    raise exception 'notification-schedule: a snooze for an unknown device was accepted';
  exception when foreign_key_violation then
    checks := checks + 1;
  end;
  delete from push_subscriptions where endpoint = 'https://push.example/snooze-test';
  if exists (select 1 from notification_snoozes where endpoint = 'https://push.example/snooze-test') then
    raise exception 'notification-schedule: a removed device kept its snoozes';
  end if;
  checks := checks + 1;
  if not (select relrowsecurity from pg_class where oid = 'notification_snoozes'::regclass)
     or exists (select 1 from pg_policies where tablename = 'notification_snoozes') then
    raise exception 'notification-schedule: notification_snoozes must have RLS and no client policy';
  end if;
  checks := checks + 1;

  raise notice 'notification-schedule: all % checks passed', checks;
end $$;
