-- The live calendar link: turned on, published, rotated and turned off by a
-- member who can edit, never by a view-only one, and kept to its household.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/schema.sql
--   psql -v ON_ERROR_STOP=1 -f tests/calendar-feed.sql
do $$
declare
  owner_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  hid uuid;
  other_hid uuid;
  code text;
  tok text;
  tok2 text;
  ok boolean;
  ics text := E'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
  checks int := 0;
begin
  insert into auth.users (id, email) values
    (owner_id, 'cal-owner@example.com'), (viewer_id, 'cal-viewer@example.com'), (other_id, 'cal-other@example.com');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  hid := create_household('Owner');
  code := create_invite();
  perform set_config('request.jwt.claim.sub', viewer_id::text, true);
  perform join_household(code, 'Viewer');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  update household_members set role = 'viewer' where user_id = viewer_id;
  perform set_config('request.jwt.claim.sub', other_id::text, true);
  other_hid := create_household('Other');

  -- ── Off until turned on ───────────────────────────────────────────────────
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  if save_calendar_feed(ics) then
    raise exception 'calendar-feed: publishing with the link off created one';
  end if;
  if exists (select 1 from calendar_feeds where household_id = hid) then
    raise exception 'calendar-feed: a row exists before the link was turned on';
  end if;
  checks := checks + 1;

  -- ── On, published, and the same link on a second call ─────────────────────
  tok := enable_calendar_feed(false, false);
  if tok !~ '^[0-9a-f]{64}$' then raise exception 'calendar-feed: token %', tok; end if;
  if not save_calendar_feed(ics) then raise exception 'calendar-feed: publish failed'; end if;
  if (select c.ics from calendar_feeds c where c.token = tok) is distinct from ics then
    raise exception 'calendar-feed: the published text is not what was sent';
  end if;
  if enable_calendar_feed(true, false) <> tok then
    raise exception 'calendar-feed: turning it on again changed the link';
  end if;
  if not (select include_income from calendar_feeds where household_id = hid) then
    raise exception 'calendar-feed: include_income was not stored';
  end if;
  checks := checks + 1;

  -- ── Not a calendar is refused ─────────────────────────────────────────────
  begin
    perform save_calendar_feed('<html>');
    raise exception 'calendar-feed: accepted something that is not a calendar';
  exception when others then
    if sqlerrm like 'calendar-feed:%' then raise; end if;
  end;
  checks := checks + 1;

  -- ── A view-only member can neither publish nor switch it ──────────────────
  perform set_config('request.jwt.claim.sub', viewer_id::text, true);
  if save_calendar_feed(E'BEGIN:VCALENDAR\r\nX-EVIL:1\r\nEND:VCALENDAR\r\n') then
    raise exception 'calendar-feed: a viewer published';
  end if;
  begin
    perform disable_calendar_feed();
    raise exception 'calendar-feed: a viewer turned the link off';
  exception when insufficient_privilege then null;
  end;
  begin
    perform enable_calendar_feed(false, true);
    raise exception 'calendar-feed: a viewer rotated the link';
  exception when insufficient_privilege then null;
  end;
  -- …but sees it, being a member.
  if (select count(*) from calendar_feeds where household_id = hid) <> 1 then
    raise exception 'calendar-feed: the row is missing';
  end if;
  checks := checks + 1;

  -- ── Another household publishes only its own ──────────────────────────────
  perform set_config('request.jwt.claim.sub', other_id::text, true);
  perform enable_calendar_feed(false, false);
  perform save_calendar_feed(E'BEGIN:VCALENDAR\r\nX-OTHER:1\r\nEND:VCALENDAR\r\n');
  if (select c.ics from calendar_feeds c where c.token = tok) is distinct from ics then
    raise exception 'calendar-feed: another household overwrote this one';
  end if;
  checks := checks + 1;

  -- ── Rotating replaces the link; turning off removes it ────────────────────
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  tok2 := enable_calendar_feed(false, true);
  if tok2 = tok or exists (select 1 from calendar_feeds where token = tok) then
    raise exception 'calendar-feed: the old link still works after a new one';
  end if;
  perform disable_calendar_feed();
  if exists (select 1 from calendar_feeds where household_id = hid) then
    raise exception 'calendar-feed: turning it off left the row';
  end if;
  if not exists (select 1 from calendar_feeds where household_id = other_hid) then
    raise exception 'calendar-feed: turning it off removed another household''s';
  end if;
  checks := checks + 1;

  raise notice 'calendar-feed: % checks passed', checks;
end $$;
