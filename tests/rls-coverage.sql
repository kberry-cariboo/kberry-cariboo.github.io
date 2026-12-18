-- Every table in the public schema has Row Level Security on.
--
-- In a Supabase project the anon key reaches every public table through the
-- REST API, and RLS is the only thing between that key and the rows. A table
-- added without `enable row level security` is readable and writable by anyone
-- who has loaded the app — which is how notification_schedule_items (every
-- household's upcoming bills) shipped. This fails on the next one.
--
--   psql -v ON_ERROR_STOP=1 -f supabase/schema.sql
--   psql -v ON_ERROR_STOP=1 -f tests/rls-coverage.sql
do $$
declare
  missing text;
  n int;
begin
  select string_agg(c.relname, ', ' order by c.relname), count(*)
    into missing, n
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if n > 0 then
    raise exception 'FAIL rls-coverage: % public table(s) without row level security: %', n, missing;
  end if;
  select count(*) into n from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relkind in ('r', 'p');
  raise notice 'PASS rls-coverage: all % public tables have row level security', n;
end $$;
