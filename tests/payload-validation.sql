-- Server-side validation of a live save (cf_payload_problems): a payload the
-- app would never send is refused whole, with the reasons, and nothing of it
-- is written; a good one, and the legacy-blob upgrade, are untouched.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/schema.sql
--   psql -v ON_ERROR_STOP=1 -f tests/payload-validation.sql
do $$
declare
  owner_id uuid := gen_random_uuid();
  hid uuid;
  good jsonb := jsonb_build_object(
    'schemaVersion', 10,
    'entries', jsonb_build_array(
      jsonb_build_object('id', 'v1', 'desc', 'Rent', 'type', 'expense', 'amount', 165000, 'startDate', '2026-01-01',
                         'repeats', true, 'recurEvery', 1, 'recurUnit', 'month', 'recurDays', '[]'::jsonb, 'recurEnd', ''),
      jsonb_build_object('id', 'v2', 'desc', 'Gym', 'type', 'expense', 'amount', 4000, 'startDate', '2026-01-05',
                         'repeats', true, 'recurEvery', 2, 'recurUnit', 'week', 'recurDays', '[1]'::jsonb, 'recurEnd', '2026-12-31',
                         'monthlyAmounts', '[4000, null, 4500]'::jsonb)),
    'overridesByYr', jsonb_build_object('2026', jsonb_build_object(
      'v1-2026-2-1', jsonb_build_object('amount', 170000, 'month', 2, 'day', 3, 'actualAmount', null))));
  p text[];
  msg text;
  checks int := 0;
  -- One bad thing at a time, each with the words its reason must contain.
  bad record;
begin
  insert into auth.users (id, email) values (owner_id, 'valid-owner@example.com');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  hid := create_household('Validation');

  -- ── A good payload has no problems, and saves ─────────────────────────────
  p := cf_payload_problems(good);
  if cardinality(p) > 0 then raise exception 'validation: a good payload was refused: %', p; end if;
  perform save_household(good);
  if (select count(*) from entries where household_id = hid) <> 2 then
    raise exception 'validation: the good payload did not save';
  end if;
  checks := checks + 1;

  -- ── Each kind of bad field is named ───────────────────────────────────────
  for bad in select * from (values
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-02-30"}]}'::jsonb, 'not a real date'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"today"}]}', 'not a real date'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1}]}', 'is missing'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":"12","startDate":"2026-01-01"}]}', 'amount is not a number'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":12.5,"startDate":"2026-01-01"}]}', 'whole number of cents'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1e15,"startDate":"2026-01-01"}]}', 'out of range'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01","repeats":true,"recurEnd":"2026-04-30"}]}', 'before it starts'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01","repeats":true,"recurEnd":"2026-13-01"}]}', 'end date'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01","repeats":true,"recurEvery":0}]}', 'repeats every 0'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01","repeats":true,"recurEvery":1.5}]}', 'repeats every 1.5'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01","recurUnit":"fortnight"}]}', 'fortnight'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01","recurDays":[1,9]}]}', '0 to 6'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01","monthlyAmounts":[1,"two"]}]}', 'month-by-month'),
    ('{"schemaVersion":10,"entries":[{"id":"x","amount":1,"startDate":"2026-05-01"},{"id":"x","amount":2,"startDate":"2026-05-01"}]}', 'same id'),
    ('{"schemaVersion":10,"entries":[{"amount":1,"startDate":"2026-05-01"}]}', 'no id'),
    ('{"schemaVersion":10,"entries":{"id":"x"}}', 'entries is not a list'),
    ('{"schemaVersion":10,"entries":["x"]}', 'not a record'),
    ('{"schemaVersion":10,"overridesByYr":{"2026":{"a-2026-0-1":{"month":12}}}}', 'month 12'),
    ('{"schemaVersion":10,"overridesByYr":{"2026":{"a-2026-0-1":{"day":0}}}}', 'day 0'),
    ('{"schemaVersion":10,"overridesByYr":{"2026":{"a-2026-0-1":{"amount":"lots"}}}}', 'amount is not a number'),
    ('{"schemaVersion":10,"overridesByYr":{"2026":{"a-2026-0-1":{"actualAmount":true}}}}', 'amount paid'),
    ('{"schemaVersion":10,"overridesByYr":{"next":{}}}', 'not a year'),
    ('{"schemaVersion":10,"overridesByYr":[]}', 'not a record')
  ) t(payload, words) loop
    p := cf_payload_problems(bad.payload);
    if cardinality(p) = 0 or array_to_string(p, ' | ') not like '%' || bad.words || '%' then
      raise exception 'validation: % gave % (wanted "%")', bad.payload, p, bad.words;
    end if;
    checks := checks + 1;
  end loop;

  -- ── Before amounts were cents, a fraction is fine ─────────────────────────
  p := cf_payload_problems('{"schemaVersion":7,"entries":[{"id":"x","amount":12.5,"startDate":"2026-01-01"}]}');
  if cardinality(p) > 0 then raise exception 'validation: a dollars-era amount was refused: %', p; end if;
  checks := checks + 1;

  -- ── Only so many reasons are listed ───────────────────────────────────────
  p := cf_payload_problems(jsonb_build_object('schemaVersion', 10, 'entries',
         (select jsonb_agg(jsonb_build_object('id', 'b' || i, 'amount', 'x', 'startDate', 'nope')) from generate_series(1, 50) i)), 5);
  if cardinality(p) <> 5 then raise exception 'validation: % reasons listed, wanted 5', cardinality(p); end if;
  checks := checks + 1;

  -- ── Each live save refuses it, writes nothing, and says why ───────────────
  begin
    perform save_household(jsonb_build_object('schemaVersion', 10, 'entries',
      (good->'entries') || '[{"id":"v3","desc":"Broken","amount":1,"startDate":"2026-02-30"}]'::jsonb));
    raise exception 'validation: save_household accepted a bad payload';
  exception when sqlstate '22023' then
    get stacked diagnostics msg = message_text;
    if msg not like '%nothing was written%' or msg not like '%''Broken''%not a real date%' then
      raise exception 'validation: the refusal said %', msg;
    end if;
  end;
  if exists (select 1 from entries where household_id = hid and id = 'v3') then
    raise exception 'validation: part of a refused save was written';
  end if;
  checks := checks + 1;

  begin
    perform save_household(jsonb_build_object('schemaVersion', 10, 'overridesByYr', '{"2026":{"v1-2026-0-1":{"day":40}}}'::jsonb),
                           (select updated_at from household_settings where household_id = hid));
    raise exception 'validation: the conflict-aware save accepted a bad payload';
  exception when sqlstate '22023' then null;
  end;
  checks := checks + 1;

  begin
    perform save_household_fields(jsonb_build_object('schemaVersion', 10, 'entries', '[{"id":"v1","amount":1,"startDate":"2026-01-01","recurDays":[7]}]'::jsonb),
                                  cf_field_versions(hid));
    raise exception 'validation: save_household_fields accepted a bad payload';
  exception when sqlstate '22023' then null;
  end;
  if (select amount from entries where household_id = hid and id = 'v1') is distinct from 165000 then
    raise exception 'validation: a refused field save changed an entry';
  end if;
  checks := checks + 1;

  -- ── Not callable from outside ─────────────────────────────────────────────
  if has_function_privilege('authenticated', 'cf_payload_problems(jsonb, int)', 'execute') then
    raise exception 'validation: cf_payload_problems is callable by a signed-in user';
  end if;
  checks := checks + 1;

  raise notice 'payload-validation: % checks passed', checks;
end $$;
