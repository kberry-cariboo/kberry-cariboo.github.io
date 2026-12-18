-- CashFlow Budget — Supabase schema (normalized)
--
-- Run this once in your Supabase project's SQL editor (Dashboard -> SQL Editor ->
-- New query -> paste this whole file -> Run). Safe to re-run: every statement is
-- idempotent (create-if-not-exists / drop-and-recreate policies & functions), and
-- the data migration at the bottom only runs for households that haven't been
-- migrated yet.
--
-- Model: a "household" is a shared budget. Each real person signs in with their own
-- Supabase account (email + password) and joins a household either by creating one
-- (first-time sign-up) or by entering an invite code from an existing member. All
-- household members can read and write the same shared budget data.
--
-- Storage: budget data lives in normalized tables (entries, entry_overrides,
-- categories, year_configs, budget_targets, templates, completed_occurrences,
-- goals, holidays, holiday_years, household_settings) instead of the old
-- single-JSONB-blob household_data table. Receipt images are stored as binary blobs (bytea) in the receipts table.
-- The app reads/writes through the load_household / save_household /
-- put_receipt / delete_receipt RPCs, which run as security definer and scope
-- everything to the calling user's household.
--
-- Migration: the DO block at the end copies each household's old household_data
-- JSONB blob into the normalized tables (including extracting inline base64
-- receipt images into the receipts table). It only runs for households that have
-- blob data but no household_settings row yet, so re-running is safe. The old
-- household_data table is kept untouched as a read-only backup — once you've
-- verified your data in the app you may drop it.
--
-- Security: Row Level Security (RLS) is the actual access boundary — the anon key
-- shipped in the app's source is not a secret, it just identifies your project.
-- Nobody can read/write another household's data because every policy and RPC
-- below checks the caller is a member of the household they're touching.

-- No extensions. This file used to open with `create extension if not exists
-- pgcrypto`, because create_invite() drew its randomness from that extension's
-- gen_random_bytes(). On a Supabase project that line is a no-op — pgcrypto is
-- already installed, in the `extensions` schema — and `set search_path = public`
-- meant the function could not see it. The schema deployed clean and inviting
-- someone failed with "function gen_random_bytes(integer) does not exist".
--
-- Everything here now uses gen_random_uuid(), which is core Postgres from 13 on
-- and needs no extension to be installed, or reachable, or anywhere in
-- particular. (Requires PG13+; Supabase is well past that.) Removing the line
-- does not uninstall anything from a database that already has it.

create table if not exists households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My Household',
  created_at timestamptz not null default now()
);

create table if not exists household_members (
  household_id uuid not null references households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  full_name text not null default '',
  disabled boolean not null default false,
  role text not null default 'member',
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table if not exists household_invites (
  code text primary key,
  household_id uuid not null references households(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_by uuid references auth.users(id),
  used_at timestamptz
);

-- LEGACY: the old single-JSONB-blob store. No longer written or read by the app;
-- kept only as the migration source and as a pre-migration backup. Drop it once
-- you've verified your data migrated correctly:  drop table household_data;
create table if not exists household_data (
  household_id uuid primary key references households(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  schema_version int not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

-- Normalized budget tables ----------------------------------------------------
--
-- Money columns (app schema v8+, round-9 AR5): the client stores every
-- amount as integer cents, so these numeric(14,2) columns always hold whole
-- numbers (165000, never 1650.00) despite the 2-decimal scale — that's just
-- headroom, not a unit hint. A row written by a pre-v8 client is still
-- dollars; cf_apply_household_payload passes values through untouched
-- either way, and the client upgrades old data on load by checking
-- household_settings.schema_version (see centsifyHouseholdPayload in
-- household-sync.js).

-- One row per register entry (a one-off or recurring income/expense).
create table if not exists entries (
  household_id uuid not null references households(id) on delete cascade,
  id text not null,                         -- client-generated, opaque (see cf_id)
  sort_order int not null default 0,
  description text not null default '',
  type text not null default 'expense' check (type in ('income', 'expense')),
  amount numeric(14,2) not null default 0,
  start_date date not null,
  repeats boolean not null default false,
  recur_every int not null default 1,
  recur_unit text not null default 'month' check (recur_unit in ('day','week','month','year','semimonth','monthend','monthweekday')),
  recur_nth int,                            -- 'monthweekday' only: 1-5, or -1 for last
  banking_day boolean,                      -- repeating income only: true = always shift a payday off a
                                            -- closed day, false = never, null = guess from the description
  recur_days int[] not null default '{}',   -- weekdays (0-6) for weekly schedules
  recur_end date,                           -- null = ongoing
  category text not null default 'Uncategorized',
  notes text not null default '',
  monthly_amounts numeric[],                -- 12 per-month amounts, or null
  created_by uuid,                          -- auth user who created it (null for legacy rows)
  primary key (household_id, id)
);

-- Per-occurrence edits of a recurring entry ("this date only").
-- occurrence_id format: '<entryId>-<year>-<month0>-<day>'.
create table if not exists entry_overrides (
  household_id uuid not null references households(id) on delete cascade,
  year int not null,
  occurrence_id text not null,
  description text,
  amount numeric(14,2),
  day int,
  month int,                                -- set when the occurrence was moved to another month
  actual_amount numeric(14,2),              -- reconciled "actual amount paid", separate from the plan
  skipped boolean not null default false,   -- this date was skipped; it generates no occurrence
  notes text,
  saved_at timestamptz,
  updated_by uuid,                          -- who last edited this occurrence
  history jsonb not null default '[]'::jsonb,
  primary key (household_id, year, occurrence_id)
);

create table if not exists categories (
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  color text,
  sort_order int not null default 0,
  primary key (household_id, name)
);
-- What the category is for tax purposes (charity, medical, …; see TAX_TAGS in
-- src/lib/tax.ts), for the year-end tax summary. Null for most.
alter table categories add column if not exists tax_tag text;

-- Where a household's money lives. A credit card is an ordinary row here whose
-- balance simply runs below zero — the client keeps one arithmetic for every
-- account, and `kind` only decides how the account is described and sorted.
create table if not exists accounts (
  household_id uuid not null references households(id) on delete cascade,
  id text not null,
  name text not null,
  kind text not null default 'chequing',
  -- How much of the budget year's opening balance sits in this account. Only
  -- meaningful on accounts after the first, which takes the remainder — see
  -- accountOpenings() in the client.
  opening numeric(14,2) not null default 0,
  sort_order int not null default 0,
  primary key (household_id, id)
);

create table if not exists year_configs (
  household_id uuid not null references households(id) on delete cascade,
  year int not null,
  opening_balance numeric(14,2) not null default 0,
  primary key (household_id, year)
);

-- Monthly budget target per category ("2026:0" keys in the old blob).
create table if not exists budget_targets (
  household_id uuid not null references households(id) on delete cascade,
  year int not null,
  month int not null check (month between 0 and 11),
  category text not null,
  amount numeric(14,2) not null default 0,
  primary key (household_id, year, month, category)
);

create table if not exists templates (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  sort_order int not null default 0,
  description text not null default '',
  type text not null default 'expense' check (type in ('income', 'expense')),
  amount numeric(14,2) not null default 0,
  category text not null default '',
  repeats boolean not null default false,
  recur_every int not null default 1,
  recur_unit text not null default 'month',
  recur_days int[] not null default '{}',
  notes text not null default ''
);

-- Occurrences ticked off as paid/done. occurrence_id as in entry_overrides.
create table if not exists completed_occurrences (
  household_id uuid not null references households(id) on delete cascade,
  occurrence_id text not null,
  completed_at timestamptz not null default now(),
  primary key (household_id, occurrence_id)
);

-- What the household owns, for the net worth figure. A flat record on
-- purpose: a name, a kind, a value and the date that value was last
-- confirmed. No growth rate and no history — a figure typed in March is a
-- figure from March, and `as_of` is what lets the app say so instead of
-- presenting a stale guess as a measurement.
create table if not exists assets (
  household_id uuid not null references households(id) on delete cascade,
  id text not null,                         -- client-generated, opaque (see cf_id)
  sort_order int not null default 0,
  name text not null default '',
  kind text not null default 'other',
  value numeric(14,2) not null default 0,
  as_of date,
  note text not null default '',
  created_at timestamptz,
  primary key (household_id, id)
);

-- Registered-account contribution room (RRSP, TFSA, FHSA): one row per
-- person, account and year. `room` is what CRA reports; `contributed` is what
-- went in outside the budget; `category` names the budget category whose
-- spending counts as contributions on top of it.
create table if not exists tax_rooms (
  household_id uuid not null references households(id) on delete cascade,
  id text not null,                         -- client-generated, opaque (see cf_id)
  sort_order int not null default 0,
  owner text not null default '',
  kind text not null default 'tfsa' check (kind in ('rrsp', 'tfsa', 'fhsa')),
  year int not null,
  room numeric(14,2) not null default 0,
  contributed numeric(14,2) not null default 0,
  category text not null default '',
  note text not null default '',
  primary key (household_id, id)
);

-- The live calendar link (review §4.4 follow-up). A calendar app subscribes to
-- a URL and re-reads it every few hours; it cannot sign in or send a header,
-- so the URL's own token is the credential. The ics-feed Edge Function looks
-- the token up here and returns `ics`, which the app publishes whenever a
-- writer opens it and the bills have changed (save_calendar_feed). The events
-- come from the same engine as everything else (holiday shifts, skips, moved
-- dates), which a server-side rebuild could not promise. One link per
-- household; a new link replaces the old one, which then stops working.
create table if not exists calendar_feeds (
  household_id uuid primary key references households(id) on delete cascade,
  token text not null unique check (token ~ '^[0-9a-f]{64}$'),
  ics text not null default '' check (length(ics) <= 2000000),
  include_income boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Shared costs between people (review §4.10): what one person paid and how it
-- splits, or a settlement from one to another. People are names, not member
-- ids — a roommate need not be in the app. src/lib/split.ts.
create table if not exists shared_items (
  household_id uuid not null references households(id) on delete cascade,
  id text not null,                         -- client-generated, opaque (see cf_id)
  sort_order int not null default 0,
  kind text not null default 'expense' check (kind in ('expense', 'settle')),
  day date,
  description text not null default '',
  amount numeric(14,2) not null default 0,
  paid_by text not null default '',
  occurrence_id text,
  note text not null default '',
  primary key (household_id, id)
);
create table if not exists shared_shares (
  household_id uuid not null,
  item_id text not null,
  person text not null,
  sort_order int not null default 0,
  amount numeric(14,2) not null default 0,
  primary key (household_id, item_id, person),
  foreign key (household_id, item_id) references shared_items(household_id, id) on delete cascade
);

create table if not exists goals (
  household_id uuid not null references households(id) on delete cascade,
  id text not null,                         -- client-generated, opaque (see cf_id)
  sort_order int not null default 0,
  name text not null default '',
  target numeric(14,2) not null default 0,
  saved numeric(14,2) not null default 0,
  monthly numeric(14,2) not null default 0,
  target_date date,
  entry_id text,                            -- linked "monthly contribution" entry
  payout_entry_id text,                     -- linked "payout" expense entry
  -- 0 for a goal that happens once, which is every goal that predates this
  -- column. A sinking fund says how often it comes round: 12 for insurance
  -- once a year, 3 for something quarterly.
  repeat_months int not null default 0,
  created_at timestamptz,
  primary key (household_id, id)
);
alter table goals add column if not exists repeat_months int not null default 0;

-- One row per tracked debt. This was a jsonb blob on household_settings while
-- every other thing the household owns — entries, accounts, goals, templates,
-- budget targets, holidays — had a table, and it is the only one of them that
-- is money: a balance, an interest rate and a monthly payment, the three
-- figures the Payoff screen does arithmetic on. In the blob they were
-- untyped, unconstrained and unqueryable, stored as *strings* of cents next
-- to numeric(14,2) columns holding the same unit everywhere else.
--
-- `key` is the client's own map key, kept verbatim: 'manual_<id>' for one
-- typed in by hand, or the sanitised description of the recurring expense the
-- tracker matched it to. It is the identity the client works in, so it is the
-- identity here.
--
-- Every column is nullable on purpose. The client distinguishes "not filled in
-- yet" from zero — a debt with a payment and no balance is a real state the
-- tracker renders differently ("payments found, no balances yet") — and
-- load_household strips nulls back out, so a record round-trips as exactly the
-- fields it was saved with rather than gaining empty ones.
create table if not exists debts (
  household_id uuid not null references households(id) on delete cascade,
  key text not null,
  sort_order int not null default 0,
  label text,
  balance numeric(14,2),
  rate numeric(12,6),                       -- an annual percentage, not money
  payment numeric(14,2),
  hidden boolean,
  primary key (household_id, key)
);

-- The edit history of one occurrence override: one row per previous value,
-- oldest first, capped client-side at ten.
--
-- It was a jsonb array on entry_overrides, and each element carried `prev` — a
-- spread of the whole override as it was, *including its own `_history`*. So
-- the second edit stored the first edit's history inside itself, the third
-- stored the second's, and the payload grew with the square of the edits on a
-- busy occurrence. The columns below hold what a previous value actually is;
-- the nested copy of the log inside the log is the one thing that does not
-- survive, and it was never anything but a duplicate of the rows around it.
create table if not exists entry_override_history (
  household_id uuid not null references households(id) on delete cascade,
  year int not null,
  occurrence_id text not null,
  seq int not null,                         -- position in the list, oldest first
  ts timestamptz,
  by_user uuid,
  prev_description text,
  prev_amount numeric(14,2),
  prev_day int,
  prev_month int,
  prev_actual_amount numeric(14,2),
  prev_skipped boolean,
  prev_notes text,
  prev_saved_at timestamptz,
  prev_by uuid,
  primary key (household_id, year, occurrence_id, seq)
);

-- What changed, who changed it, and when. One row per record; the client keeps
-- the newest ACTIVITY_LIMIT of them and this table holds exactly what the
-- client last sent, so the cap stays in one place.
--
-- It was a jsonb array on household_settings, justified as "append-only,
-- bounded, and only ever read back whole". True of the log, but it is still a
-- list of records with four fields each, and the reason to keep it in the
-- database at all is so a shared household can answer "what happened while I
-- was away" — a question rows answer and a blob does not.
--
-- `at` is the client's own timestamp rather than a server default: the log is
-- ordered by it, and a row inserted on a later sync must not sort ahead of one
-- that happened before it.
create table if not exists activity_log (
  household_id uuid not null references households(id) on delete cascade,
  id text not null,                         -- client-generated, opaque (see cf_id)
  at timestamptz,
  by_user uuid,                             -- absent for a household of one
  kind text,
  what text,
  primary key (household_id, id)
);
-- Entry history (review §4.12). An activity line about an entry names the
-- entry and what happened to it, and for an edit, an end or a delete keeps the
-- entry as it was before, so Activity can open the entry and put that version
-- back. One row per such line, keyed by the line's id; it goes when the line
-- does. The snap_* columns are an entry's own columns, all nullable: a field
-- the version didn't have comes back absent rather than as a default.
create table if not exists entry_versions (
  household_id uuid not null references households(id) on delete cascade,
  activity_id text not null,                -- activity_log.id of the line
  entry_id text,                            -- the entry the line is about now
  op text check (op in ('add', 'edit', 'end', 'delete', 'restore')),
  snap_id text,                             -- null: no earlier version (an add)
  description text,
  type text,
  amount numeric(14,2),
  start_date date,
  repeats boolean,
  recur_every int,
  recur_unit text,
  recur_days int[],
  recur_nth int,
  banking_day boolean,
  account_id text,
  to_account_id text,
  recur_end date,
  category text,
  notes text,
  monthly_amounts numeric[],
  created_by uuid,
  transfer_direction text,
  copied_from text,
  primary key (household_id, activity_id)
);

-- Statutory holidays, one row per date. These decide when payroll that falls on
-- a closed day is actually deposited (the budget marks the row rather than
-- moving it — see priorBankingDay in src/lib/dates.js), and Settings →
-- Statutory Holidays adds, edits and removes them.
--
-- `source` records where a date came from, which is what lets a fetch from
-- canada-holidays.ca replace the published dates while leaving alone anything
-- someone typed in by hand:
--   'manual'    — added or edited in Settings
--   'published' — from a canada-holidays.ca fetch
--   'computed'  — seeded from British Columbia's rules when the year was first
--                 edited (see computeBCHolidays in src/lib/holidays.js)
create table if not exists holidays (
  household_id uuid not null references households(id) on delete cascade,
  holiday_date date not null,
  name text not null default '',
  optional boolean not null default false,   -- BC lists Easter Monday and Boxing Day as optional
  source text not null default 'manual',
  primary key (household_id, holiday_date)
);

-- One row per year whose holiday list the household has taken over.
--
-- Without this there is no way to tell "this household deleted every holiday in
-- 2027" from "nobody has touched 2027", and the two mean opposite things: the
-- first is an empty list, the second falls back to the built-in BC rules. A row
-- here says the rows in `holidays` for that year are the whole truth, however
-- few of them there are.
create table if not exists holiday_years (
  household_id uuid not null references households(id) on delete cascade,
  year int not null,
  primary key (household_id, year)
);

-- One row per household: scalar preferences that used to ride along in the blob.
create table if not exists household_settings (
  household_id uuid primary key references households(id) on delete cascade,
  active_year int,
  alert_threshold numeric(14,2),
  dark_mode boolean,
  forecast_horizon int,
  ai_api_key text,
  col_order text[] not null default '{}',
  reg_filter text,
  reg_filter_cats text[] not null default '{}',
  reg_filter_scheds text[] not null default '{}',
  reg_filter_status text[] not null default '{}',
  dash_hidden jsonb not null default '{}'::jsonb,
  dash_order text[] not null default '{}',
  currency text,
  locale text,
  holiday_region text,
  debt_data jsonb not null default '{}'::jsonb,
  deleted_copy_ids jsonb not null default '{}'::jsonb,
  -- Reverse-chronological "what changed" log, capped client-side. Opaque
  -- jsonb like debt_data above rather than a table of its own: it is
  -- append-only, bounded, and only ever read back whole.
  activity jsonb not null default '[]'::jsonb,
  schema_version int,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

-- debt_data/deleted_copy_ids were added after this table's initial release —
-- `create table if not exists` above is a no-op on an already-migrated
-- database, so existing installs need these columns added explicitly.
alter table household_settings add column if not exists debt_data jsonb not null default '{}'::jsonb;
alter table household_settings add column if not exists deleted_copy_ids jsonb not null default '{}'::jsonb;

-- Fields the client keeps that these tables originally had nowhere to put ------
--
-- cf_apply_household_payload used to write the columns it knew about and ignore
-- the rest of the payload, so a field with no column here didn't fail — it just
-- never arrived, and the next load quietly replaced the user's work with a copy
-- that never had it. Each of these was found that way:
--
--   entries.transfer_direction  a "transfer" entry came back as an expense,
--   + 'transfer' in the type    flipping its sign in the running balance
--   entries.copied_from         the year-copy provenance stamp, without which
--                               copies re-pair by guesswork
--   entry_overrides.month       "move this occurrence to another month" snapped
--                               back on reload (day survived, month didn't)
--   entry_overrides.actual_amount   a reconciled "actual amount paid" was lost
--   entry_overrides.skipped     a skipped occurrence came back from the dead
--   household_settings.rollover  the per-category envelope-rollover flags,
--                               which live under budgetTargets._rollover
--
-- A top-level key can no longer fail this way: cf_payload_keys() below declares
-- what the payload may carry, cf_apply_household_payload refuses anything else
-- outright, and tests/payload-fields.mjs fails if that list and the client's
-- HOUSEHOLD_FIELDS drift apart. Fields *inside* an entry or an override (the
-- first five above) are still only covered by tests/payload-roundtrip.mjs —
-- add one to its fixture whenever you add one here.
do $$
begin
  if exists (select 1 from pg_constraint
             where conrelid = 'entries'::regclass and contype = 'c'
               and pg_get_constraintdef(oid) like '%type = ANY%'
               and pg_get_constraintdef(oid) not like '%transfer%') then
    alter table entries drop constraint if exists entries_type_check;
    alter table entries add constraint entries_type_check
      check (type in ('income', 'expense', 'transfer'));
  end if;
end $$;
-- Two further recurrence units — the last day of the month, and the nth named
-- weekday of the month — widen the same check the same way the 'transfer' type
-- did above. An older client never sends them, so this is safe to run ahead of
-- a deploy.
do $$
begin
  if exists (select 1 from pg_constraint
             where conrelid = 'entries'::regclass and contype = 'c'
               and pg_get_constraintdef(oid) like '%recur_unit%'
               and pg_get_constraintdef(oid) not like '%monthweekday%') then
    alter table entries drop constraint if exists entries_recur_unit_check;
    alter table entries add constraint entries_recur_unit_check
      check (recur_unit in ('day','week','month','year','semimonth','monthend','monthweekday'));
  end if;
end $$;
-- Which occurrence of the weekday the 'monthweekday' schedule means: 1-5
-- counting forward, or -1 for the last one. Null for every other unit.
alter table entries add column if not exists recur_nth int;
alter table entries add column if not exists banking_day boolean;
-- Which account an entry moves money in, and — for a transfer between two of
-- them — which account it moves money into. Both null on everything written
-- before accounts existed; the client reads null as the default account.
alter table entries add column if not exists account_id text;
alter table entries add column if not exists to_account_id text;
alter table entries add column if not exists transfer_direction text;
alter table entries add column if not exists copied_from text;
alter table entry_overrides add column if not exists month int;
-- Who last edited an occurrence. Null for every row written before this
-- existed, which reads as "nobody recorded" and displays as nothing.
alter table entry_overrides add column if not exists updated_by uuid;
-- Currency, number formatting and which region's statutory holidays to
-- compute. Null on every existing row, which the client reads as its
-- defaults (CAD / en-CA / BC) — so an upgrade changes nothing on screen.
alter table household_settings add column if not exists currency text;
alter table household_settings add column if not exists locale text;
alter table household_settings add column if not exists holiday_region text;
alter table household_settings add column if not exists activity jsonb not null default '[]'::jsonb;
alter table entry_overrides add column if not exists actual_amount numeric(14,2);
alter table entry_overrides add column if not exists skipped boolean not null default false;
alter table household_settings add column if not exists rollover jsonb not null default '{}'::jsonb;
-- Stamped once, when a household's legacy debt_data blob has been unpacked
-- into the debts table. It is what stops a re-run of this file — the
-- documented upgrade procedure — from resurrecting debts the user has since
-- deleted: without a marker the only available gate is "debts is empty for
-- this household", which is also true of a household that deliberately
-- deleted its last one.
alter table household_settings add column if not exists debts_migrated_at timestamptz;

-- One-shot backfills, recorded so a re-run of this file — the documented
-- upgrade procedure — does not run them again. The alternative gate, "the new
-- column is still empty", is also true of a household that has deliberately
-- emptied it, which would mean handing back a hidden panel or a rollover flag
-- the user had just cleared.
create table if not exists cf_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);

-- Three settings that were jsonb maps of `{ id: true }`. They are sets: the
-- client only ever reads them for truthiness, and writes a key or deletes it.
-- A set is a text[], which is what col_order, dash_order and the three
-- reg_filter_* columns beside them already are — so these are the odd ones
-- out rather than the pattern.
--
-- dash_hidden is the exception worth naming: the Customize dialog writes
-- `{ [id]: false }` when you *show* a panel again, so the old map carried
-- entries that meant "not hidden". Absent and false are the same thing to
-- every reader, so the array holds only the ids that are actually hidden and
-- a false-valued key simply does not survive — which is a narrowing of the
-- representation, not of the behaviour.
alter table household_settings add column if not exists dash_hidden_ids text[] not null default '{}';
alter table household_settings add column if not exists deleted_copy_id_list text[] not null default '{}';
alter table household_settings add column if not exists rollover_categories text[] not null default '{}';

do $$
begin
  if not exists (select 1 from cf_migrations where name = 'settings_json_sets_to_arrays') then
    update household_settings s
       set dash_hidden_ids = coalesce((
             select array_agg(k order by k) from jsonb_each(s.dash_hidden) x(k, v)
             where jsonb_typeof(v) <> 'null' and v not in ('false'::jsonb, '0'::jsonb, '""'::jsonb)), '{}'),
           deleted_copy_id_list = coalesce((
             select array_agg(k order by k) from jsonb_each(s.deleted_copy_ids) x(k, v)
             where jsonb_typeof(v) <> 'null' and v not in ('false'::jsonb, '0'::jsonb, '""'::jsonb)), '{}'),
           rollover_categories = coalesce((
             select array_agg(k order by k) from jsonb_each(s.rollover) x(k, v)
             where jsonb_typeof(v) <> 'null' and v not in ('false'::jsonb, '0'::jsonb, '""'::jsonb)), '{}');
    insert into cf_migrations (name) values ('settings_json_sets_to_arrays');
    raise notice 'settings: dash_hidden / deleted_copy_ids / rollover unpacked into text[] columns.';
  end if;
end $$;

-- Three settings that used to sit on the device only. budget_col_order is the
-- Budget grid's column order, beside col_order for the Entries grid, which was
-- always the household's; debt_extra and debt_sim_excluded are the two inputs
-- to the payoff simulation, and they decide the debt-free date and the total
-- interest the Payoff screen reports, so on the device they meant two people
-- could read different answers off the same household.
alter table household_settings add column if not exists budget_col_order text[] not null default '{}';
alter table household_settings add column if not exists debt_extra text;
alter table household_settings add column if not exists debt_sim_excluded text[] not null default '{}';

-- Client row ids are text, not bigint -----------------------------------------
--
-- These columns started as bigint because the app minted ids with Date.now().
-- It now uses crypto.randomUUID(), and a UUID is not a bigint: every entry and
-- goal created since that change was dropped on the way in — cf_apply_household_payload
-- skipped any row whose id didn't parse as a number, silently, so the app
-- looked fine until the next reload put the server's copy back. Widening the
-- columns is the fix; the guard keeps a re-run from rewriting tables that are
-- already text.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'entries'
               and column_name = 'id' and data_type <> 'text') then
    alter table entries alter column id type text using id::text;
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'goals'
               and column_name = 'id' and data_type <> 'text') then
    alter table goals alter column id type text using id::text;
    alter table goals alter column entry_id type text using entry_id::text;
    alter table goals alter column payout_entry_id type text using payout_entry_id::text;
  end if;
end $$;


-- Receipt images, stored as binary blobs in the database. Receipts are strictly
-- per-occurrence — each dated instance of a (possibly repeating) entry has its
-- own receipt slot:
--   'override:<year>:<occurrenceId>'     — the only form the app writes
-- ('entry:<entryId>' keys appear transiently while migrating legacy blob data
--  and are re-keyed to the entry's start-date occurrence by the migration
--  blocks at the bottom of this file.)
create table if not exists receipts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  owner_key text not null,
  mime text not null default 'image/jpeg',
  data bytea not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, owner_key)
);
-- A fingerprint of each image: hex SHA-256 of the bytes, set by put_receipt.
-- load_household hands out the fingerprints rather than the images, and a
-- device fetches (get_receipt) only the ones it does not already hold with that
-- fingerprint. Every load used to carry every receipt the household had ever
-- attached, base64, whether or not anything was going to look at it.
alter table receipts add column if not exists sig text;
update receipts set sig = encode(sha256(data), 'hex') where sig is null;
-- Set by trigger rather than by each writer: put_receipt is not the only way
-- an image arrives (a restored backup or a legacy blob carries them inline),
-- and a receipt with no fingerprint would be fetched again on every load.
create or replace function cf_receipt_sig()
returns trigger language plpgsql as $$
begin
  new.sig := encode(sha256(new.data), 'hex');
  return new;
end $$;
drop trigger if exists trg_receipt_sig on receipts;
create trigger trg_receipt_sig before insert or update of data on receipts
  for each row execute function cf_receipt_sig();

-- Push notifications -----------------------------------------------------------
--
-- One row per subscribed browser/device (not per user — the same person's
-- phone and laptop are separate endpoints and can want different delivery
-- times). `endpoint` is the push service's URL for that device and is the
-- natural key; it also rotates occasionally, which is why the app re-registers
-- its subscription on every launch.
create table if not exists push_subscriptions (
  endpoint text primary key,
  household_id uuid not null references households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,                     -- client public key (payload encryption)
  auth text not null,                       -- client auth secret (payload encryption)
  timezone text not null default 'UTC',     -- IANA name, e.g. 'America/Vancouver'
  notify_hour int not null default 8,       -- local hour-of-day to deliver at (0-23)
  failure_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_household_idx on push_subscriptions (household_id);

-- Alerts the app has precomputed for upcoming dates. The client owns all the
-- money math (recurrence expansion, overrides, carry-forward balances) and
-- publishes a flat "on this date, say this" list covering the next ~90 days;
-- the Edge Function just looks up today's rows. See the long comment on
-- buildNotificationSchedule in src/lib/push.js for why the split falls here.
--
-- One row per day that has bills due ('bills_due'), carrying every bill for
-- that day in `items` as [{id, desc, cents}] — one notification per day, with
-- the individual bills itemised inside it. The list is what lets the sender
-- drop bills marked paid after the schedule was written and re-word the
-- message around what's left, which is the one part that can't be
-- precomputed. occurrence_id is reserved for alerts that are about a single
-- occurrence; digests and 'low_balance' use an empty string.
--
-- These two tables are dropped and recreated rather than altered: both are
-- entirely derived (the app republishes the schedule within seconds of being
-- opened, and the ledger only matters for alerts already sent today), so
-- rebuilding them is cheaper and less error-prone than migrating a primary
-- key in place. Re-running this file therefore clears both — harmless.
-- The items table below references this one, so it goes first; on a re-run
-- both are recreated together a few lines down.
drop table if exists notification_schedule_items;
drop table if exists notification_schedule;
create table notification_schedule (
  household_id uuid not null references households(id) on delete cascade,
  for_date date not null,
  kind text not null,                       -- 'bills_due' | 'low_balance'
  occurrence_id text not null default '',   -- '' for alerts with no occurrence
  title text not null,
  body text not null default '',
  url text not null default './',
  created_at timestamptz not null default now(),
  primary key (household_id, for_date, kind, occurrence_id)
);
create index if not exists notification_schedule_date_idx on notification_schedule (for_date);

-- The bills itemised inside a 'bills_due' notification: one row each, rather
-- than the [{id, desc, cents}] jsonb array they used to be. Dropped and
-- recreated with its parent for the same reason — the schedule is derived and
-- republished within seconds of the app being opened.
drop table if exists notification_schedule_items;
create table notification_schedule_items (
  household_id uuid not null,
  for_date date not null,
  kind text not null,
  occurrence_id text not null default '',
  seq int not null,
  entry_id text,
  description text not null default '',
  cents numeric(14,2) not null default 0,
  primary key (household_id, for_date, kind, occurrence_id, seq),
  foreign key (household_id, for_date, kind, occurrence_id)
    references notification_schedule (household_id, for_date, kind, occurrence_id) on delete cascade
);

-- Delivery ledger. The cron runs hourly (it has to, to hit every timezone's
-- chosen hour), so this is what stops a device being notified twice for the
-- same alert.
drop table if exists notification_sends;
create table notification_sends (
  endpoint text not null,
  for_date date not null,
  kind text not null,
  occurrence_id text not null default '',
  sent_at timestamptz not null default now(),
  primary key (endpoint, for_date, kind, occurrence_id)
);

-- "Remind me later" on a bill reminder. The service worker has no session, so
-- the notification-snooze function writes this row after checking the signed
-- token the reminder carried; send-notifications re-sends it once remind_at
-- has passed and deletes the row. Derived and short-lived (a day at most), so
-- created if missing rather than migrated. Removing a device removes its
-- snoozes.
create table if not exists notification_snoozes (
  endpoint text not null references push_subscriptions(endpoint) on delete cascade,
  for_date date not null,
  kind text not null,
  occurrence_id text not null default '',
  remind_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (endpoint, for_date, kind, occurrence_id)
);
create index if not exists notification_snoozes_remind_idx on notification_snoozes (remind_at);

alter table households enable row level security;
alter table household_members enable row level security;
alter table household_invites enable row level security;
alter table household_data enable row level security;
alter table entries enable row level security;
alter table entry_overrides enable row level security;
alter table categories enable row level security;
alter table accounts enable row level security;
alter table year_configs enable row level security;
alter table budget_targets enable row level security;
alter table templates enable row level security;
alter table completed_occurrences enable row level security;
alter table assets enable row level security;
alter table tax_rooms enable row level security;
alter table shared_items enable row level security;
alter table calendar_feeds enable row level security;
alter table shared_shares enable row level security;
alter table goals enable row level security;
alter table debts enable row level security;
alter table activity_log enable row level security;
alter table entry_versions enable row level security;
alter table entry_override_history enable row level security;
alter table holidays enable row level security;
alter table holiday_years enable row level security;
alter table household_settings enable row level security;
alter table receipts enable row level security;
alter table push_subscriptions enable row level security;
alter table notification_schedule enable row level security;
alter table notification_sends enable row level security;
-- These two had no RLS, which in a Supabase project means the anon key can read
-- and write them through the REST API: notification_schedule_items holds every
-- household's upcoming bill names and amounts. Neither has a policy, because
-- no client reads either directly — the service role (send-notifications) and
-- this file's own functions, which run as the owner, are the only users, and
-- both bypass RLS. tests/rls-coverage.sql keeps every public table covered.
alter table notification_schedule_items enable row level security;
alter table cf_migrations enable row level security;
-- Like the two above: the service role (the two notification functions) is
-- its only user, so RLS with no policy keeps the anon key out entirely.
alter table notification_snoozes enable row level security;

-- Helper: is the calling user a member of household `hid`?
-- security definer + a fixed search_path so it can be used inside RLS policies
-- (which run as the querying role) without those policies needing direct
-- select access to household_members themselves.
create or replace function is_household_member(hid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists(
    select 1 from household_members m
    where m.household_id = hid and m.user_id = auth.uid() and not m.disabled
  );
$$;

create or replace function is_household_owner(hid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists(
    select 1 from household_members m
    where m.household_id = hid and m.user_id = auth.uid() and m.role = 'owner' and not m.disabled
  );
$$;

-- A member who may change things. 'viewer' is the read-only role: they load
-- the household exactly as anyone else does — every policy that governs
-- reading still asks is_household_member — and every path that writes asks
-- this instead.
--
-- Deliberately a role value rather than a flag, so a member has one status
-- rather than two that can disagree. Anything that is not 'viewer' can write,
-- which means a household from before this existed carries on unchanged.
create or replace function is_household_writer(hid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists(
    select 1 from household_members m
    where m.household_id = hid and m.user_id = auth.uid()
      and m.role is distinct from 'viewer' and not m.disabled
  );
$$;

drop policy if exists "read own household" on households;
create policy "read own household" on households
  for select using (is_household_member(id));

drop policy if exists "read household members" on household_members;
create policy "read household members" on household_members
  for select using (is_household_member(household_id));

drop policy if exists "update own member row" on household_members;
create policy "update own member row" on household_members
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "owner can update any member" on household_members;
create policy "owner can update any member" on household_members
  for update using (is_household_owner(household_id)) with check (is_household_owner(household_id));

-- "update own member row" above lets a member update their own row's columns
-- with no restriction, which would otherwise let a disabled member simply
-- flip their own `disabled` flag back to false (or self-promote `role` to
-- 'owner') via a direct client update. RLS policies can't compare a row's
-- old vs. new values on their own, so a trigger enforces it: only an owner
-- (already permitted via the sibling policy above) may change these columns.
create or replace function enforce_member_self_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_household_owner(new.household_id)
     and (new.disabled is distinct from old.disabled or new.role is distinct from old.role) then
    raise exception 'Only a household owner can change role or disabled status.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_member_self_update on household_members;
create trigger trg_enforce_member_self_update
  before update on household_members
  for each row execute function enforce_member_self_update();

-- Legacy blob: readable (so you can inspect the pre-migration backup) but no
-- longer writable — the app now writes only to the normalized tables.
drop policy if exists "read household data" on household_data;
create policy "read household data" on household_data
  for select using (is_household_member(household_id));
drop policy if exists "update household data" on household_data;
drop policy if exists "insert household data" on household_data;

-- Normalized tables: members can read their household's rows directly.
-- All writes go through the security-definer RPCs below, which keeps every
-- save atomic (one transaction across all tables).
drop policy if exists "member read entries" on entries;
create policy "member read entries" on entries
  for select using (is_household_member(household_id));

drop policy if exists "member read entry_overrides" on entry_overrides;
create policy "member read entry_overrides" on entry_overrides
  for select using (is_household_member(household_id));

drop policy if exists "member read categories" on categories;
create policy "member read categories" on categories
  for select using (is_household_member(household_id));

drop policy if exists "member read accounts" on accounts;
create policy "member read accounts" on accounts
  for select using (is_household_member(household_id));

drop policy if exists "member read year_configs" on year_configs;
create policy "member read year_configs" on year_configs
  for select using (is_household_member(household_id));

drop policy if exists "member read budget_targets" on budget_targets;
create policy "member read budget_targets" on budget_targets
  for select using (is_household_member(household_id));

drop policy if exists "member read templates" on templates;
create policy "member read templates" on templates
  for select using (is_household_member(household_id));

drop policy if exists "member read completed_occurrences" on completed_occurrences;
create policy "member read completed_occurrences" on completed_occurrences
  for select using (is_household_member(household_id));

drop policy if exists "member read assets" on assets;
create policy "member read assets" on assets
  for select using (is_household_member(household_id));

drop policy if exists "member read shared_items" on shared_items;
create policy "member read shared_items" on shared_items
  for select using (is_household_member(household_id));
drop policy if exists "member read shared_shares" on shared_shares;
create policy "member read shared_shares" on shared_shares
  for select using (is_household_member(household_id));

-- Members see the link (Settings shows it); the feed itself is served by the
-- Edge Function with the service role, by token. Writes go through the RPCs.
drop policy if exists "member read calendar_feeds" on calendar_feeds;
create policy "member read calendar_feeds" on calendar_feeds
  for select using (is_household_member(household_id));

drop policy if exists "member read tax_rooms" on tax_rooms;
create policy "member read tax_rooms" on tax_rooms
  for select using (is_household_member(household_id));

drop policy if exists "member read goals" on goals;
create policy "member read goals" on goals
  for select using (is_household_member(household_id));

drop policy if exists "member read debts" on debts;
create policy "member read debts" on debts
  for select using (is_household_member(household_id));

drop policy if exists "member read activity_log" on activity_log;
create policy "member read activity_log" on activity_log
  for select using (is_household_member(household_id));

drop policy if exists "member read entry_versions" on entry_versions;
create policy "member read entry_versions" on entry_versions
  for select using (is_household_member(household_id));

drop policy if exists "member read entry_override_history" on entry_override_history;
create policy "member read entry_override_history" on entry_override_history
  for select using (is_household_member(household_id));

drop policy if exists "member read holidays" on holidays;
create policy "member read holidays" on holidays
  for select using (is_household_member(household_id));

drop policy if exists "member read holiday_years" on holiday_years;
create policy "member read holiday_years" on holiday_years
  for select using (is_household_member(household_id));

drop policy if exists "member read household_settings" on household_settings;
create policy "member read household_settings" on household_settings
  for select using (is_household_member(household_id));

drop policy if exists "member read receipts" on receipts;
create policy "member read receipts" on receipts
  for select using (is_household_member(household_id));

-- Push subscriptions: you can see your own devices (Settings lists how many
-- are registered), but not other household members' — an endpoint URL is a
-- send capability, so it stays scoped to the user who created it.
drop policy if exists "read own push subscriptions" on push_subscriptions;
create policy "read own push subscriptions" on push_subscriptions
  for select using (user_id = auth.uid());

drop policy if exists "member read notification_schedule" on notification_schedule;
create policy "member read notification_schedule" on notification_schedule
  for select using (is_household_member(household_id));

-- notification_sends is written only by the Edge Function (service role, which
-- bypasses RLS) and read by nobody else — no policy means no access for
-- anon/authenticated, which is exactly right.

-- Invites: members can see invites for their own household (to display
-- pending/used codes); creation and redemption go through the RPCs below,
-- which run as security definer so a brand-new member (not yet in the
-- household) can redeem a code without needing broader table access.
drop policy if exists "read own household invites" on household_invites;
create policy "read own household invites" on household_invites
  for select using (is_household_member(household_id));

-- Safe-cast helpers ------------------------------------------------------------
-- The old blob was written by many app versions; these swallow malformed values
-- instead of aborting the whole migration/save. Internal only (not API surface).

create or replace function cf_num(t text, fallback numeric default null)
returns numeric language plpgsql immutable as $$
begin
  return t::numeric;
exception when others then
  return fallback;
end $$;

create or replace function cf_int(t text, fallback int default null)
returns int language plpgsql immutable as $$
begin
  return round(t::numeric)::int;
exception when others then
  return fallback;
end $$;

-- Client-generated row ids (entries, goals). These are opaque strings the app
-- makes up — crypto.randomUUID() since genId() started guarding against two
-- rows created in the same millisecond sharing an id, and plain millisecond
-- numbers before that. Anything non-empty is a valid id; the only rows worth
-- refusing are ones with no id at all.
create or replace function cf_id(t text)
returns text
language sql
immutable
as $$ select nullif(btrim(coalesce(t, '')), '') $$;

-- Ids go back to the client as the JSON type they arrived as. A household
-- created before genId() switched to UUIDs holds plain numbers, and those ids
-- are cross-referenced from places this function doesn't rewrite — a goal's
-- entryId, `copiedFrom` inside a jsonb blob, occurrence keys built by string
-- interpolation. Handing back "123" where the client expects 123 would break
-- every one of those comparisons, so a digits-only id is emitted as a number
-- and anything else (a UUID) as the string it is.
create or replace function cf_id_json(t text)
returns jsonb
language sql
immutable
as $$
  select case
    when t is null then 'null'::jsonb
    when t ~ '^\d{1,18}$' then to_jsonb(t::bigint)
    else to_jsonb(t)
  end
$$;

create or replace function cf_bigint(t text, fallback bigint default null)
returns bigint language plpgsql immutable as $$
begin
  return round(t::numeric)::bigint;
exception when others then
  return fallback;
end $$;

create or replace function cf_bool(t text, fallback boolean default null)
returns boolean language plpgsql immutable as $$
begin
  return t::boolean;
exception when others then
  return fallback;
end $$;

create or replace function cf_date(t text)
returns date language plpgsql immutable as $$
begin
  return nullif(t, '')::date;
exception when others then
  return null;
end $$;

create or replace function cf_ts(t text)
returns timestamptz language plpgsql immutable as $$
begin
  return nullif(t, '')::timestamptz;
exception when others then
  return null;
end $$;

-- The keys of a `{ id: true }` map, as a sorted array — the set those maps
-- always were. false, 0, "" and null are all "not in the set", because the
-- client reads these for truthiness only and the Customize dialog writes an
-- explicit false when you un-hide a panel.
-- A uuid, or null when the text isn't one. `by` on an activity record is the
-- member who made the change and is absent in a household of one.
create or replace function cf_uuid(t text)
returns uuid language plpgsql immutable as $$
begin
  return t::uuid;
exception when others then
  return null;
end $$;

create or replace function cf_truthy_keys(j jsonb)
returns text[] language sql immutable as $$
  select coalesce((
    select array_agg(k order by k)
    from jsonb_each(case when jsonb_typeof(j) = 'object' then j else '{}'::jsonb end) x(k, v)
    where jsonb_typeof(v) <> 'null'
      and v not in ('false'::jsonb, '0'::jsonb, '""'::jsonb)
  ), '{}'::text[]);
$$;

-- The inverse: a set of ids back into the `{ id: true }` map the client works
-- in. An empty set is an empty object, never null.
create or replace function cf_keys_true(a text[])
returns jsonb language sql immutable as $$
  select coalesce((select jsonb_object_agg(k, true) from unnest(coalesce(a, '{}')) k), '{}'::jsonb);
$$;

create or replace function cf_text_array(j jsonb)
returns text[] language sql immutable as $$
  select coalesce(
    (select array_agg(x.v order by x.o)
       from jsonb_array_elements_text(
              case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end
            ) with ordinality x(v, o)),
    '{}'::text[]
  );
$$;

create or replace function cf_int_array(j jsonb)
returns int[] language sql immutable as $$
  select coalesce(
    (select array_agg(cf_int(x.v, 0) order by x.o)
       from jsonb_array_elements_text(
              case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end
            ) with ordinality x(v, o)),
    '{}'::int[]
  );
$$;

create or replace function cf_num_array(j jsonb)
returns numeric[] language sql immutable as $$
  select case when jsonb_typeof(j) = 'array' then
    (select coalesce(array_agg(cf_num(x.v, 0) order by x.o), '{}'::numeric[])
       from jsonb_array_elements_text(j) with ordinality x(v, o))
  end;
$$;

-- Every top-level key of the save payload that this schema has somewhere to put.
-- The client's own declaration of the same set is HOUSEHOLD_FIELDS in
-- src/lib/household-sync.js, and tests/payload-fields.mjs fails if the two ever
-- disagree — so a field added to one and not the other is caught before it
-- ships, without needing a database to notice.
--
-- Keep the order and the wording identical to that table: the test compares
-- them as sets, but a reviewer compares them by eye.
create or replace function cf_payload_keys()
returns text[] language sql immutable as $$
  select array[
    'entries', 'overridesByYr', 'yearConfigs', 'categories', 'categoryColors',
    'activeYear', 'alertThreshold', 'goals', 'budgetTargets', 'templates',
    'completed', 'debtData', 'deletedCopyIds', 'holidays',
    'debtExtra', 'debtSimExcluded',
    'currency', 'locale', 'holidayRegion', 'activity', 'accounts', 'assets',
    'taxRooms', 'categoryTaxTags', 'sharedItems'
  ]::text[];
$$;

-- Envelope keys the client adds around the household fields. Not data, so they
-- have no row in HOUSEHOLD_FIELDS, but they are legitimately in the payload.
create or replace function cf_payload_meta_keys()
returns text[] language sql immutable as $$
  select array['schemaVersion', 'savedAt']::text[];
$$;

-- Keys this schema used to store and deliberately no longer does. A browser tab
-- opened before the change still sends them, and every legacy household_data
-- blob contains them, so they are ignored rather than refused — unlike a key
-- nobody has ever heard of, which means the client is newer than the database.
-- Never delete a key from here: that would start rejecting saves from a client
-- that is merely old.
create or replace function cf_payload_retired_keys()
returns text[] language sql immutable as $$
  -- aiApiKey: a personal credential with its own billing, and every household
  -- member can read household_settings. Dropped from the sync in schema v8.
  -- The other ten are one person's view of the household, not the household:
  -- they moved to member_preferences (see the end of this file), and a tab
  -- opened before that still sends them.
  select array['aiApiKey',
    'darkMode', 'forecastHorizon', 'colOrder', 'budgetColOrder', 'dashHidden',
    'dashOrder', 'regFilter', 'regFilterCats', 'regFilterScheds', 'regFilterStatus'
  ]::text[];
$$;

-- Server-side validation of a live save (review §5: "the server trusts the
-- client"). The save below coerces as it goes — an unreadable start date
-- became today, an unknown schedule unit became monthly, a weekday of 9 became
-- 9 — and coercing was right for decoding a years-old blob, but on a live save
-- it meant a client bug was written over the household without a word. These
-- are the rules the app already holds its own data to (src/lib/invariants.ts
-- sets a breaking entry aside rather than saving it), so a current client
-- never trips them; what does is a broken or hand-made request, and that is
-- refused whole with the reasons, before anything is written.
--
-- Returns the problems, at most `lim` of them; empty when the payload is fine.
create or replace function cf_payload_problems(d jsonb, lim int default 10)
returns text[]
language plpgsql
immutable
set search_path = public
as $$
declare
  out text[] := '{}';
  e jsonb;
  y record;
  o record;
  label text;
  cents boolean := coalesce(cf_int(d->>'schemaVersion'), 0) >= 8;
  start_d date;
  end_d date;
  ids text[] := '{}';
  v jsonb;
  real_date constant text := '^\d{4}-\d{2}-\d{2}$';
begin
  if d is null or jsonb_typeof(d) <> 'object' then
    return array['the payload is not a JSON object'];
  end if;

  if d ? 'entries' and jsonb_typeof(d->'entries') <> 'array' then
    out := out || 'entries is not a list'::text;
  elsif jsonb_typeof(d->'entries') = 'array' then
    for e in select value from jsonb_array_elements(d->'entries') loop
      exit when cardinality(out) >= lim;
      if jsonb_typeof(e) <> 'object' then
        out := out || 'an entry is not a record'::text;
        continue;
      end if;
      label := 'entry ' || coalesce(quote_literal(nullif(e->>'desc', '')), coalesce(e->>'id', '(no id)'));
      if cf_id(e->>'id') is null then
        out := out || (label || ' has no id');
      elsif cf_id(e->>'id') = any (ids) then
        out := out || (label || ' has the same id as another entry');
      else
        ids := ids || cf_id(e->>'id');
      end if;
      start_d := case when coalesce(e->>'startDate', '') ~ real_date then cf_date(e->>'startDate') end;
      if start_d is null or extract(year from start_d) not between 1900 and 2200 then
        out := out || (label || ': its date ' || coalesce(quote_literal(e->>'startDate'), 'is missing') || ' is not a real date');
        start_d := null;
      end if;
      if jsonb_typeof(e->'amount') is distinct from 'number' then
        out := out || (label || ': its amount is not a number');
      elsif cents and (e->>'amount')::numeric <> round((e->>'amount')::numeric) then
        out := out || (label || ': its amount is not a whole number of cents');
      elsif abs((e->>'amount')::numeric) >= 1e12 then
        out := out || (label || ': its amount is out of range');
      end if;
      if coalesce(e->>'recurEnd', '') <> '' then
        end_d := case when e->>'recurEnd' ~ real_date then cf_date(e->>'recurEnd') end;
        if end_d is null then
          out := out || (label || ': its end date ' || quote_literal(e->>'recurEnd') || ' is not a real date');
        elsif start_d is not null and end_d < start_d then
          out := out || (label || ': it ends (' || end_d || ') before it starts (' || start_d || ')');
        end if;
      end if;
      if cf_bool(e->>'repeats') and e ? 'recurEvery' and jsonb_typeof(e->'recurEvery') <> 'null'
         and not (jsonb_typeof(e->'recurEvery') = 'number' and (e->>'recurEvery')::numeric >= 1
                  and (e->>'recurEvery')::numeric = round((e->>'recurEvery')::numeric)) then
        out := out || (label || ': it repeats every ' || (e->>'recurEvery'));
      end if;
      if coalesce(e->>'recurUnit', '') <> ''
         and not (e->>'recurUnit' in ('day','week','month','year','semimonth','monthend','monthweekday')) then
        out := out || (label || ': its schedule ' || quote_literal(e->>'recurUnit') || ' is not one the app has');
      end if;
      if jsonb_typeof(e->'recurDays') = 'array' and exists (
           select 1 from jsonb_array_elements(e->'recurDays') x
           where jsonb_typeof(x) <> 'number' or (x#>>'{}')::numeric not in (0, 1, 2, 3, 4, 5, 6)) then
        out := out || (label || ': its weekdays are not all 0 to 6');
      end if;
      if jsonb_typeof(e->'monthlyAmounts') in ('array', 'object') then
        for v in select value from jsonb_array_elements(case when jsonb_typeof(e->'monthlyAmounts') = 'array' then e->'monthlyAmounts' else '[]'::jsonb end)
                 union all select value from jsonb_each(case when jsonb_typeof(e->'monthlyAmounts') = 'object' then e->'monthlyAmounts' else '{}'::jsonb end) loop
          if jsonb_typeof(v) not in ('number', 'null') then
            out := out || (label || ': its month-by-month amounts are not all numbers');
            exit;
          end if;
        end loop;
      end if;
    end loop;
  end if;

  if d ? 'overridesByYr' and jsonb_typeof(d->'overridesByYr') <> 'object' then
    out := out || 'overridesByYr is not a record'::text;
  elsif jsonb_typeof(d->'overridesByYr') = 'object' then
    for y in select key, value from jsonb_each(d->'overridesByYr') loop
      exit when cardinality(out) >= lim;
      if y.key !~ '^\d{4}$' then
        out := out || ('occurrence edits filed under ' || quote_literal(y.key) || ', which is not a year');
        continue;
      end if;
      continue when jsonb_typeof(y.value) <> 'object';
      for o in select key, value from jsonb_each(y.value) loop
        exit when cardinality(out) >= lim;
        label := 'the edit to ' || o.key;
        continue when jsonb_typeof(o.value) <> 'object';
        if o.value ? 'month' and jsonb_typeof(o.value->'month') <> 'null'
           and not (jsonb_typeof(o.value->'month') = 'number' and (o.value->>'month')::numeric in (0,1,2,3,4,5,6,7,8,9,10,11)) then
          out := out || (label || ': month ' || (o.value->>'month') || ' is not 0 to 11');
        end if;
        if o.value ? 'day' and jsonb_typeof(o.value->'day') <> 'null'
           and not (jsonb_typeof(o.value->'day') = 'number' and (o.value->>'day')::numeric between 1 and 31
                    and (o.value->>'day')::numeric = round((o.value->>'day')::numeric)) then
          out := out || (label || ': day ' || (o.value->>'day') || ' is not 1 to 31');
        end if;
        if o.value ? 'amount' and jsonb_typeof(o.value->'amount') not in ('number', 'null') then
          out := out || (label || ': its amount is not a number');
        end if;
        if o.value ? 'actualAmount' and jsonb_typeof(o.value->'actualAmount') not in ('number', 'null') then
          out := out || (label || ': the amount paid is not a number');
        end if;
      end loop;
    end loop;
  end if;
  return out[1:lim];
end $$;

-- The live saves call this before writing anything.
create or replace function cf_assert_payload_valid(d jsonb)
returns void
language plpgsql
immutable
set search_path = public
as $$
declare problems text[] := cf_payload_problems(d, 5);
begin
  if cardinality(problems) > 0 then
    raise exception 'This save was refused, and nothing was written: %.', array_to_string(problems, '; ')
      using errcode = '22023', hint = 'The app checks its own data before saving, so this means the request did not come from a current copy of the app, or the app has a bug. Reload, and if it happens again, download a backup from Settings.';
  end if;
end $$;

-- Decompose a full payload (the app's in-memory shape, or the legacy blob) into
-- the normalized tables. Each section only runs when its key is present, so a
-- legacy blob missing newer keys never wipes anything it doesn't know about.
-- Inline base64 `attachment` data URLs (present in legacy blobs and backups)
-- are extracted into the receipts table as binary blobs; normal app saves strip
-- attachments client-side and manage receipts through put_receipt/delete_receipt.
create or replace function cf_apply_household_payload(hid uuid, d jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  unknown_keys text[];
begin
  if d is null or jsonb_typeof(d) <> 'object' then
    raise exception 'Invalid payload: expected a JSON object.';
  end if;

  -- Refuse a payload carrying a field this schema has nowhere to put. --------
  --
  -- Everything below writes the keys it knows about and, before this check,
  -- ignored the rest — so a field with no column behind it failed *silently*:
  -- the save succeeded, the app looked right, and the next load handed the
  -- user back a copy that never had it. Seven features were lost that way
  -- (holidays, transfers, skipped occurrences, reconciled actual amounts,
  -- occurrences moved to another month, copy provenance, and the per-category
  -- rollover flags), and none of them raised anything.
  --
  -- The realistic cause is a client newer than the database — the site
  -- updated, this file not re-run — so failing the save is the safe outcome:
  -- the edit stays on the device as unsaved work the app already warns about,
  -- instead of being written to a server that quietly discards half of it.
  --
  -- An *older* client is the opposite case and must keep working, so keys this
  -- schema has retired are ignored here, not refused.
  select array_agg(k order by k) into unknown_keys
  from jsonb_object_keys(d) k
  where not (k = any (cf_payload_keys()))
    and not (k = any (cf_payload_meta_keys()))
    and not (k = any (cf_payload_retired_keys()));

  if unknown_keys is not null then
    raise exception 'This database has no column for: %. It is older than the app that sent this save — re-run supabase/schema.sql, then save again. Nothing was written.',
      array_to_string(unknown_keys, ', ');
  end if;

  -- entries ---------------------------------------------------------------
  -- Upsert + anti-join delete instead of delete-all-then-reinsert-all: a
  -- save no longer rewrites every row in the household's largest table when
  -- only one entry changed. The client still sends its full current entries
  -- array (no wire-format change), so "not in the payload" reliably means
  -- "deleted client-side" for the anti-join below.
  if jsonb_typeof(d->'entries') = 'array' then
    insert into entries (household_id, id, sort_order, description, type, amount,
                         start_date, repeats, recur_every, recur_unit, recur_days,
                         recur_nth, banking_day, account_id, to_account_id,
                         recur_end, category, notes, monthly_amounts, created_by,
                         transfer_direction, copied_from)
    select hid,
           cf_id(e.value->>'id'),
           e.ord,
           coalesce(e.value->>'desc', ''),
           case when e.value->>'type' in ('income', 'transfer') then e.value->>'type' else 'expense' end,
           abs(coalesce(cf_num(e.value->>'amount'), 0)),
           coalesce(cf_date(e.value->>'startDate'), current_date),
           coalesce(cf_bool(e.value->>'repeats'), false),
           greatest(coalesce(cf_int(e.value->>'recurEvery'), 1), 1),
           case when e.value->>'recurUnit' in ('day','week','month','year','semimonth','monthend','monthweekday')
                then e.value->>'recurUnit' else 'month' end,
           cf_int_array(e.value->'recurDays'),
           cf_int(e.value->>'recurNth'),
           cf_bool(e.value->>'bankingDay'),
           nullif(e.value->>'accountId', ''),
           nullif(e.value->>'toAccountId', ''),
           cf_date(e.value->>'recurEnd'),
           coalesce(nullif(e.value->>'category', ''), 'Uncategorized'),
           coalesce(e.value->>'notes', ''),
           cf_num_array(e.value->'monthlyAmounts'),
           case when (e.value->>'userId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then (e.value->>'userId')::uuid end,
           case when e.value->>'transferDirection' = 'in' then 'in'
                when e.value->>'transferDirection' = 'out' then 'out' end,
           cf_id(e.value->>'copiedFrom')
    from jsonb_array_elements(d->'entries') with ordinality e(value, ord)
    where cf_id(e.value->>'id') is not null
    on conflict (household_id, id) do update set
      sort_order = excluded.sort_order,
      description = excluded.description,
      type = excluded.type,
      amount = excluded.amount,
      start_date = excluded.start_date,
      repeats = excluded.repeats,
      recur_every = excluded.recur_every,
      recur_unit = excluded.recur_unit,
      recur_days = excluded.recur_days,
      recur_nth = excluded.recur_nth,
      banking_day = excluded.banking_day,
      account_id = excluded.account_id,
      to_account_id = excluded.to_account_id,
      recur_end = excluded.recur_end,
      category = excluded.category,
      notes = excluded.notes,
      monthly_amounts = excluded.monthly_amounts,
      created_by = excluded.created_by,
      transfer_direction = excluded.transfer_direction,
      copied_from = excluded.copied_from
    where (entries.sort_order, entries.description, entries.type, entries.amount,
           entries.start_date, entries.repeats, entries.recur_every, entries.recur_unit,
           entries.recur_days, entries.recur_nth, entries.banking_day,
           entries.account_id, entries.to_account_id, entries.recur_end, entries.category, entries.notes,
           entries.monthly_amounts, entries.created_by,
           entries.transfer_direction, entries.copied_from)
      is distinct from
          (excluded.sort_order, excluded.description, excluded.type, excluded.amount,
           excluded.start_date, excluded.repeats, excluded.recur_every, excluded.recur_unit,
           excluded.recur_days, excluded.recur_nth, excluded.banking_day,
           excluded.account_id, excluded.to_account_id, excluded.recur_end, excluded.category, excluded.notes,
           excluded.monthly_amounts, excluded.created_by,
           excluded.transfer_direction, excluded.copied_from);

    delete from entries e
    where e.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'entries') x(value)
        where cf_id(x.value->>'id') = e.id
      );

    -- inline receipt images riding on entries (legacy blob / backup import)
    insert into receipts (household_id, owner_key, mime, data)
    select hid,
           'entry:' || (e.value->>'id'),
           coalesce(substring(e.value->>'attachment' from '^data:([^;,]+);base64,'), 'image/jpeg'),
           decode(regexp_replace(e.value->>'attachment', '^data:[^,]*,', ''), 'base64')
    from jsonb_array_elements(d->'entries') e(value)
    where e.value->>'attachment' like 'data:%;base64,%'
      and cf_id(e.value->>'id') is not null
    on conflict (household_id, owner_key)
      do update set mime = excluded.mime, data = excluded.data, updated_at = now();

    -- receipts whose entry no longer exists
    delete from receipts r
    where r.household_id = hid and r.owner_key like 'entry:%'
      and not exists (select 1 from entries e
                      where e.household_id = hid and r.owner_key = 'entry:' || e.id);
  end if;

  -- per-occurrence overrides ------------------------------------------------
  -- Same upsert + anti-join-delete pattern as entries above.
  if jsonb_typeof(d->'overridesByYr') = 'object' then
    insert into entry_overrides (household_id, year, occurrence_id, description,
                                 amount, day, month, actual_amount, skipped,
                                 notes, saved_at, updated_by)
    select hid,
           cf_int(y.key, null),
           o.key,
           o.value->>'desc',
           cf_num(o.value->>'amount'),
           cf_int(o.value->>'day'),
           cf_int(o.value->>'month'),
           cf_num(o.value->>'actualAmount'),
           coalesce(cf_bool(o.value->>'skipped'), false),
           o.value->>'notes',
           cf_ts(o.value->>'_savedAt'),
           case when (o.value->>'_by') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then (o.value->>'_by')::uuid end
    from jsonb_each(d->'overridesByYr') y(key, value),
         jsonb_each(case when jsonb_typeof(y.value) = 'object'
                         then y.value else '{}'::jsonb end) o(key, value)
    where cf_int(y.key, null) is not null
    on conflict (household_id, year, occurrence_id) do update set
      description = excluded.description,
      amount = excluded.amount,
      day = excluded.day,
      month = excluded.month,
      actual_amount = excluded.actual_amount,
      skipped = excluded.skipped,
      notes = excluded.notes,
      saved_at = excluded.saved_at,
      updated_by = excluded.updated_by
    where (entry_overrides.description, entry_overrides.amount, entry_overrides.day,
           entry_overrides.month, entry_overrides.actual_amount, entry_overrides.skipped,
           entry_overrides.notes, entry_overrides.saved_at, entry_overrides.updated_by)
      is distinct from
          (excluded.description, excluded.amount, excluded.day,
           excluded.month, excluded.actual_amount, excluded.skipped,
           excluded.notes, excluded.saved_at, excluded.updated_by);

    -- The edit history of each override, as rows. Replaced wholesale per
    -- override: the client sends the list it wants kept (capped at ten), so a
    -- record that has fallen off the front is a record that goes.
    insert into entry_override_history (household_id, year, occurrence_id, seq, ts, by_user,
      prev_description, prev_amount, prev_day, prev_month, prev_actual_amount,
      prev_skipped, prev_notes, prev_saved_at, prev_by)
    select hid, cf_int(y.key, null), o.key, h.ord,
           cf_ts(h.value->>'ts'),
           cf_uuid(h.value->>'by'),
           h.value->'prev'->>'desc',
           cf_num(h.value->'prev'->>'amount'),
           cf_int(h.value->'prev'->>'day'),
           cf_int(h.value->'prev'->>'month'),
           cf_num(h.value->'prev'->>'actualAmount'),
           cf_bool(h.value->'prev'->>'skipped'),
           h.value->'prev'->>'notes',
           cf_ts(h.value->'prev'->>'_savedAt'),
           cf_uuid(h.value->'prev'->>'_by')
    from jsonb_each(d->'overridesByYr') y(key, value),
         jsonb_each(case when jsonb_typeof(y.value) = 'object' then y.value else '{}'::jsonb end) o(key, value),
         jsonb_array_elements(case when jsonb_typeof(o.value->'_history') = 'array'
                                   then o.value->'_history' else '[]'::jsonb end) with ordinality h(value, ord)
    where cf_int(y.key, null) is not null
    on conflict (household_id, year, occurrence_id, seq) do update set
      ts = excluded.ts, by_user = excluded.by_user,
      prev_description = excluded.prev_description, prev_amount = excluded.prev_amount,
      prev_day = excluded.prev_day, prev_month = excluded.prev_month,
      prev_actual_amount = excluded.prev_actual_amount, prev_skipped = excluded.prev_skipped,
      prev_notes = excluded.prev_notes, prev_saved_at = excluded.prev_saved_at,
      prev_by = excluded.prev_by;

    delete from entry_override_history hh
    where hh.household_id = hid
      and not exists (
        select 1
        from jsonb_each(d->'overridesByYr') y(key, value),
             jsonb_each(case when jsonb_typeof(y.value) = 'object' then y.value else '{}'::jsonb end) o(key, value),
             jsonb_array_elements(case when jsonb_typeof(o.value->'_history') = 'array'
                                       then o.value->'_history' else '[]'::jsonb end) with ordinality h(value, ord)
        where cf_int(y.key, null) = hh.year and o.key = hh.occurrence_id and h.ord = hh.seq
      );

    delete from entry_overrides v
    where v.household_id = hid
      and not exists (
        select 1
        from jsonb_each(d->'overridesByYr') y(key, value),
             jsonb_each(case when jsonb_typeof(y.value) = 'object'
                             then y.value else '{}'::jsonb end) o(key, value)
        where cf_int(y.key, null) = v.year and o.key = v.occurrence_id
      );

    -- inline receipt images riding on overrides
    insert into receipts (household_id, owner_key, mime, data)
    select hid,
           'override:' || y.key || ':' || o.key,
           coalesce(substring(o.value->>'attachment' from '^data:([^;,]+);base64,'), 'image/jpeg'),
           decode(regexp_replace(o.value->>'attachment', '^data:[^,]*,', ''), 'base64')
    from jsonb_each(d->'overridesByYr') y(key, value),
         jsonb_each(case when jsonb_typeof(y.value) = 'object'
                         then y.value else '{}'::jsonb end) o(key, value)
    where o.value->>'attachment' like 'data:%;base64,%'
      and cf_int(y.key, null) is not null
    on conflict (household_id, owner_key)
      do update set mime = excluded.mime, data = excluded.data, updated_at = now();

    -- receipts whose override no longer exists
    delete from receipts r
    where r.household_id = hid and r.owner_key like 'override:%'
      and not exists (select 1 from entry_overrides v
                      where v.household_id = hid
                        and r.owner_key = 'override:' || v.year || ':' || v.occurrence_id);
  end if;

  -- categories --------------------------------------------------------------
  if jsonb_typeof(d->'categories') = 'array' then
    insert into categories (household_id, name, color, sort_order, tax_tag)
    select hid, c.v,
           case when jsonb_typeof(d->'categoryColors') = 'object'
                then d->'categoryColors'->>c.v end,
           c.o,
           case when jsonb_typeof(d->'categoryTaxTags') = 'object'
                then nullif(d->'categoryTaxTags'->>c.v, '') end
    from jsonb_array_elements_text(d->'categories') with ordinality c(v, o)
    where c.v is not null and c.v <> ''
    on conflict (household_id, name) do update set
      color = excluded.color,
      sort_order = excluded.sort_order,
      -- A payload from before tax tags has no categoryTaxTags at all; it
      -- must not wipe the tags another device set.
      tax_tag = case when jsonb_typeof(d->'categoryTaxTags') = 'object'
                     then excluded.tax_tag else categories.tax_tag end
    where (categories.color, categories.sort_order, categories.tax_tag)
      is distinct from (excluded.color, excluded.sort_order,
                        case when jsonb_typeof(d->'categoryTaxTags') = 'object'
                             then excluded.tax_tag else categories.tax_tag end);

    delete from categories c
    where c.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements_text(d->'categories') x(v)
        where x.v = c.name
      );
  end if;

  -- accounts ------------------------------------------------------------------
  -- Absent from the payload is not the same as empty: an older client that
  -- predates accounts sends neither, and wiping the household's accounts
  -- because of that would strand every entry pointing at one. Only a payload
  -- that actually carries the array touches this table, matching how every
  -- other collection here behaves.
  if jsonb_typeof(d->'accounts') = 'array' then
    insert into accounts (household_id, id, name, kind, opening, sort_order)
    select hid,
           a.value->>'id',
           coalesce(nullif(a.value->>'name', ''), 'Account'),
           coalesce(nullif(a.value->>'kind', ''), 'chequing'),
           coalesce(cf_num(a.value->>'opening'), 0),
           a.ord
    from jsonb_array_elements(d->'accounts') with ordinality a(value, ord)
    where nullif(a.value->>'id', '') is not null
    on conflict (household_id, id) do update set
      name = excluded.name,
      kind = excluded.kind,
      opening = excluded.opening,
      sort_order = excluded.sort_order
    where (accounts.name, accounts.kind, accounts.opening, accounts.sort_order)
      is distinct from (excluded.name, excluded.kind, excluded.opening, excluded.sort_order);

    delete from accounts a
    where a.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'accounts') x
        where x.value->>'id' = a.id
      );
  end if;

  -- year configs --------------------------------------------------------------
  if jsonb_typeof(d->'yearConfigs') = 'array' then
    insert into year_configs (household_id, year, opening_balance)
    select hid, cf_int(y.value->>'year', null), coalesce(cf_num(y.value->>'openingBalance'), 0)
    from jsonb_array_elements(d->'yearConfigs') y(value)
    where cf_int(y.value->>'year', null) is not null
    on conflict (household_id, year) do update set
      opening_balance = excluded.opening_balance
    where year_configs.opening_balance is distinct from excluded.opening_balance;

    delete from year_configs y
    where y.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'yearConfigs') x(value)
        where cf_int(x.value->>'year', null) = y.year
      );
  end if;

  -- budget targets ("YYYY:M" -> { category: amount }) -----------------------
  if jsonb_typeof(d->'budgetTargets') = 'object' then
    insert into budget_targets (household_id, year, month, category, amount)
    select hid,
           split_part(t.key, ':', 1)::int,
           split_part(t.key, ':', 2)::int,
           c.key,
           coalesce(cf_num(c.value #>> '{}'), 0)
    from jsonb_each(d->'budgetTargets') t(key, value),
         jsonb_each(case when jsonb_typeof(t.value) = 'object'
                         then t.value else '{}'::jsonb end) c(key, value)
    where t.key ~ '^\d+:\d+$'
      and split_part(t.key, ':', 2)::int between 0 and 11
    on conflict (household_id, year, month, category) do update set
      amount = excluded.amount
    where budget_targets.amount is distinct from excluded.amount;

    delete from budget_targets b
    where b.household_id = hid
      and not exists (
        select 1
        from jsonb_each(d->'budgetTargets') t(key, value),
             jsonb_each(case when jsonb_typeof(t.value) = 'object'
                             then t.value else '{}'::jsonb end) c(key, value)
        where t.key ~ '^\d+:\d+$'
          and split_part(t.key, ':', 1)::int = b.year
          and split_part(t.key, ':', 2)::int = b.month
          and c.key = b.category
      );
  end if;

  -- templates -----------------------------------------------------------
  -- Left as delete-all-then-reinsert: templates have no client-assigned
  -- stable id (the table's `id` is server-generated on every insert), so
  -- there's nothing to upsert against. Typically a short, rarely-edited
  -- list, unlike entries/overrides, so this isn't the scaling concern.
  if jsonb_typeof(d->'templates') = 'array' then
    delete from templates where household_id = hid;
    insert into templates (household_id, sort_order, description, type, amount,
                           category, repeats, recur_every, recur_unit, recur_days, notes)
    select hid, t.ord,
           coalesce(t.value->>'desc', ''),
           case when t.value->>'type' = 'income' then 'income' else 'expense' end,
           coalesce(cf_num(t.value->>'amount'), 0),
           coalesce(t.value->>'category', ''),
           coalesce(cf_bool(t.value->>'repeats'), false),
           greatest(coalesce(cf_int(t.value->>'recurEvery'), 1), 1),
           coalesce(t.value->>'recurUnit', 'month'),
           cf_int_array(t.value->'recurDays'),
           coalesce(t.value->>'notes', '')
    from jsonb_array_elements(d->'templates') with ordinality t(value, ord);
  end if;

  -- completed occurrences -----------------------------------------------------
  -- "on conflict do nothing" + anti-join delete (rather than delete-all then
  -- reinsert) also fixes a side effect of the old approach: completed_at
  -- used to get reset to now() on every autosave for every already-completed
  -- occurrence, since the row was destroyed and recreated each time.
  if jsonb_typeof(d->'completed') = 'object' then
    insert into completed_occurrences (household_id, occurrence_id)
    select hid, c.key
    from jsonb_each(d->'completed') c(key, value)
    where c.value <> 'false'::jsonb and c.value <> 'null'::jsonb
    on conflict (household_id, occurrence_id) do nothing;

    delete from completed_occurrences co
    where co.household_id = hid
      and not exists (
        select 1 from jsonb_each(d->'completed') c(key, value)
        where c.key = co.occurrence_id and c.value <> 'false'::jsonb and c.value <> 'null'::jsonb
      );
  end if;

  -- assets --------------------------------------------------------------------
  if jsonb_typeof(d->'assets') = 'array' then
    insert into assets (household_id, id, sort_order, name, kind, value, as_of, note, created_at)
    select hid,
           cf_id(a.value->>'id'),
           a.ord,
           coalesce(a.value->>'name', ''),
           coalesce(nullif(a.value->>'kind', ''), 'other'),
           coalesce(cf_num(a.value->>'value'), 0),
           cf_date(a.value->>'asOf'),
           coalesce(a.value->>'note', ''),
           cf_ts(a.value->>'createdAt')
    from jsonb_array_elements(d->'assets') with ordinality a(value, ord)
    where cf_id(a.value->>'id') is not null
    on conflict (household_id, id) do update set
      sort_order = excluded.sort_order,
      name = excluded.name,
      kind = excluded.kind,
      value = excluded.value,
      as_of = excluded.as_of,
      note = excluded.note,
      created_at = excluded.created_at
    where (assets.sort_order, assets.name, assets.kind, assets.value,
           assets.as_of, assets.note, assets.created_at)
      is distinct from
          (excluded.sort_order, excluded.name, excluded.kind, excluded.value,
           excluded.as_of, excluded.note, excluded.created_at);

    delete from assets a
    where a.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'assets') x(value)
        where cf_id(x.value->>'id') = a.id
      );
  end if;

  -- tax rooms -----------------------------------------------------------------
  if jsonb_typeof(d->'taxRooms') = 'array' then
    insert into tax_rooms (household_id, id, sort_order, owner, kind, year, room, contributed, category, note)
    select hid,
           cf_id(t.value->>'id'),
           t.ord,
           coalesce(t.value->>'owner', ''),
           case when t.value->>'kind' in ('rrsp', 'tfsa', 'fhsa') then t.value->>'kind' else 'tfsa' end,
           cf_int(t.value->>'year', extract(year from now())::int),
           coalesce(cf_num(t.value->>'room'), 0),
           coalesce(cf_num(t.value->>'contributed'), 0),
           coalesce(t.value->>'category', ''),
           coalesce(t.value->>'note', '')
    from jsonb_array_elements(d->'taxRooms') with ordinality t(value, ord)
    where cf_id(t.value->>'id') is not null
    on conflict (household_id, id) do update set
      sort_order = excluded.sort_order,
      owner = excluded.owner,
      kind = excluded.kind,
      year = excluded.year,
      room = excluded.room,
      contributed = excluded.contributed,
      category = excluded.category,
      note = excluded.note
    where (tax_rooms.sort_order, tax_rooms.owner, tax_rooms.kind, tax_rooms.year,
           tax_rooms.room, tax_rooms.contributed, tax_rooms.category, tax_rooms.note)
      is distinct from
          (excluded.sort_order, excluded.owner, excluded.kind, excluded.year,
           excluded.room, excluded.contributed, excluded.category, excluded.note);

    delete from tax_rooms r
    where r.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'taxRooms') x(value)
        where cf_id(x.value->>'id') = r.id
      );
  end if;

  -- shared items --------------------------------------------------------------
  if jsonb_typeof(d->'sharedItems') = 'array' then
    insert into shared_items (household_id, id, sort_order, kind, day, description, amount, paid_by, occurrence_id, note)
    select hid,
           cf_id(i.value->>'id'),
           i.ord,
           case when i.value->>'kind' = 'settle' then 'settle' else 'expense' end,
           cf_date(i.value->>'date'),
           coalesce(i.value->>'desc', ''),
           coalesce(cf_num(i.value->>'amount'), 0),
           coalesce(i.value->>'paidBy', ''),
           nullif(i.value->>'occurrenceId', ''),
           coalesce(i.value->>'note', '')
    from jsonb_array_elements(d->'sharedItems') with ordinality i(value, ord)
    where cf_id(i.value->>'id') is not null
    on conflict (household_id, id) do update set
      sort_order = excluded.sort_order, kind = excluded.kind, day = excluded.day,
      description = excluded.description, amount = excluded.amount, paid_by = excluded.paid_by,
      occurrence_id = excluded.occurrence_id, note = excluded.note
    where (shared_items.sort_order, shared_items.kind, shared_items.day, shared_items.description,
           shared_items.amount, shared_items.paid_by, shared_items.occurrence_id, shared_items.note)
      is distinct from
          (excluded.sort_order, excluded.kind, excluded.day, excluded.description,
           excluded.amount, excluded.paid_by, excluded.occurrence_id, excluded.note);

    delete from shared_items x
    where x.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'sharedItems') y(value)
        where cf_id(y.value->>'id') = x.id
      );

    insert into shared_shares (household_id, item_id, person, sort_order, amount)
    select hid, cf_id(i.value->>'id'), sh.value->>'person', sh.ord,
           coalesce(cf_num(sh.value->>'amount'), 0)
    from jsonb_array_elements(d->'sharedItems') i(value),
         jsonb_array_elements(case when jsonb_typeof(i.value->'shares') = 'array'
                                   then i.value->'shares' else '[]'::jsonb end) with ordinality sh(value, ord)
    where cf_id(i.value->>'id') is not null and coalesce(sh.value->>'person', '') <> ''
    on conflict (household_id, item_id, person) do update set
      sort_order = excluded.sort_order, amount = excluded.amount
    where (shared_shares.sort_order, shared_shares.amount) is distinct from (excluded.sort_order, excluded.amount);

    delete from shared_shares x
    where x.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'sharedItems') i(value),
             jsonb_array_elements(case when jsonb_typeof(i.value->'shares') = 'array'
                                       then i.value->'shares' else '[]'::jsonb end) sh(value)
        where cf_id(i.value->>'id') = x.item_id and sh.value->>'person' = x.person
      );
  end if;

  -- goals ---------------------------------------------------------------------
  if jsonb_typeof(d->'goals') = 'array' then
    insert into goals (household_id, id, sort_order, name, target, saved, monthly,
                       target_date, entry_id, payout_entry_id, repeat_months, created_at)
    select hid,
           cf_id(g.value->>'id'),
           g.ord,
           coalesce(g.value->>'name', ''),
           coalesce(cf_num(g.value->>'target'), 0),
           coalesce(cf_num(g.value->>'saved'), 0),
           coalesce(cf_num(g.value->>'monthly'), 0),
           cf_date(g.value->>'targetDate'),
           cf_id(g.value->>'entryId'),
           cf_id(g.value->>'payoutEntryId'),
           coalesce((g.value->>'repeatMonths')::int, 0),
           cf_ts(g.value->>'createdAt')
    from jsonb_array_elements(d->'goals') with ordinality g(value, ord)
    where cf_id(g.value->>'id') is not null
    on conflict (household_id, id) do update set
      sort_order = excluded.sort_order,
      name = excluded.name,
      target = excluded.target,
      saved = excluded.saved,
      monthly = excluded.monthly,
      target_date = excluded.target_date,
      entry_id = excluded.entry_id,
      payout_entry_id = excluded.payout_entry_id,
      repeat_months = excluded.repeat_months,
      created_at = excluded.created_at
    where (goals.sort_order, goals.name, goals.target, goals.saved, goals.monthly,
           goals.target_date, goals.entry_id, goals.payout_entry_id, goals.repeat_months, goals.created_at)
      is distinct from
          (excluded.sort_order, excluded.name, excluded.target, excluded.saved, excluded.monthly,
           excluded.target_date, excluded.entry_id, excluded.payout_entry_id, excluded.repeat_months, excluded.created_at);

    delete from goals g
    where g.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'goals') x(value)
        where cf_id(x.value->>'id') = g.id
      );
  end if;

  -- activity log ----------------------------------------------------------
  -- Replaced wholesale, like every other list here: the client sends the log
  -- it wants the household to have (newest first, capped), so a record it has
  -- dropped off the end is a record that goes.
  if jsonb_typeof(d->'activity') = 'array' then
    insert into activity_log (household_id, id, at, by_user, kind, what)
    select hid,
           cf_id(a.value->>'id'),
           cf_ts(a.value->>'at'),
           cf_uuid(a.value->>'by'),
           a.value->>'kind',
           a.value->>'what'
    from jsonb_array_elements(d->'activity') a(value)
    where cf_id(a.value->>'id') is not null
    on conflict (household_id, id) do update set
      at = excluded.at, by_user = excluded.by_user,
      kind = excluded.kind, what = excluded.what
    where (activity_log.at, activity_log.by_user, activity_log.kind, activity_log.what)
      is distinct from (excluded.at, excluded.by_user, excluded.kind, excluded.what);

    delete from activity_log l
    where l.household_id = hid
      and not exists (
        select 1 from jsonb_array_elements(d->'activity') x(value)
        where cf_id(x.value->>'id') = l.id
      );

    -- A line's saved version (entry_versions) is written once with the line
    -- and never changes, so a version already stored is left alone.
    insert into entry_versions (household_id, activity_id, entry_id, op, snap_id, description, type, amount,
                                start_date, repeats, recur_every, recur_unit, recur_days, recur_nth, banking_day,
                                account_id, to_account_id, recur_end, category, notes, monthly_amounts,
                                created_by, transfer_direction, copied_from)
    select hid,
           cf_id(a.value->>'id'),
           cf_id(r->>'entryId'),
           case when r->>'op' in ('add', 'edit', 'end', 'delete', 'restore') then r->>'op' end,
           cf_id(s->>'id'),
           s->>'desc',
           case when s->>'type' in ('income', 'expense', 'transfer') then s->>'type' end,
           cf_num(s->>'amount'),
           cf_date(s->>'startDate'),
           cf_bool(s->>'repeats'),
           cf_int(s->>'recurEvery'),
           s->>'recurUnit',
           case when jsonb_typeof(s->'recurDays') = 'array' then cf_int_array(s->'recurDays') end,
           cf_int(s->>'recurNth'),
           cf_bool(s->>'bankingDay'),
           nullif(s->>'accountId', ''),
           nullif(s->>'toAccountId', ''),
           cf_date(s->>'recurEnd'),
           s->>'category',
           s->>'notes',
           case when jsonb_typeof(s->'monthlyAmounts') = 'array' then cf_num_array(s->'monthlyAmounts') end,
           cf_uuid(s->>'userId'),
           case when s->>'transferDirection' in ('in', 'out') then s->>'transferDirection' end,
           cf_id(s->>'copiedFrom')
    from jsonb_array_elements(d->'activity') a(value),
         lateral (select a.value->'ref' as r) rr,
         lateral (select case when jsonb_typeof(rr.r->'snap') = 'object' then rr.r->'snap' end as s) ss
    where cf_id(a.value->>'id') is not null
      and jsonb_typeof(rr.r) = 'object'
    on conflict (household_id, activity_id) do nothing;

    delete from entry_versions v
    where v.household_id = hid
      and not exists (select 1 from activity_log l where l.household_id = hid and l.id = v.activity_id);
  end if;

  -- debts ---------------------------------------------------------------------
  -- Keyed by the client's own map key rather than a generated id, so the
  -- object it sent and the object it gets back are the same object. Nulls are
  -- stored as nulls: cf_num('') is null, which is how "cleared" survives as
  -- something other than zero.
  if jsonb_typeof(d->'debtData') = 'object' then
    insert into debts (household_id, key, sort_order, label, balance, rate, payment, hidden)
    select hid,
           x.key,
           x.ord,
           nullif(x.value->>'label', ''),
           cf_num(x.value->>'balance'),
           cf_num(x.value->>'rate'),
           cf_num(x.value->>'payment'),
           case when x.value ? 'hidden' then (x.value->>'hidden')::boolean end
    from jsonb_each(d->'debtData') with ordinality x(key, value, ord)
    where jsonb_typeof(x.value) = 'object'
    on conflict (household_id, key) do update set
      sort_order = excluded.sort_order,
      label = excluded.label,
      balance = excluded.balance,
      rate = excluded.rate,
      payment = excluded.payment,
      hidden = excluded.hidden
    where (debts.sort_order, debts.label, debts.balance, debts.rate, debts.payment, debts.hidden)
      is distinct from
          (excluded.sort_order, excluded.label, excluded.balance, excluded.rate, excluded.payment, excluded.hidden);

    delete from debts t
    where t.household_id = hid
      and not exists (select 1 from jsonb_each(d->'debtData') y(key, value) where y.key = t.key);
  end if;

  -- statutory holidays -----------------------------------------------------
  -- Wire shape: { "2026": { "2026-07-01": { name, optional, source }, ... } }.
  -- A year present with an empty object is a household that deleted every
  -- holiday in it — that year still gets a holiday_years row, which is what
  -- stops the client falling back to the built-in rules for it.
  if jsonb_typeof(d->'holidays') = 'object' then
    insert into holiday_years (household_id, year)
    select hid, y.key::int
    from jsonb_each(d->'holidays') y(key, value)
    where y.key ~ '^\d{4}$' and jsonb_typeof(y.value) = 'object'
    on conflict (household_id, year) do nothing;

    delete from holiday_years hy
    where hy.household_id = hid
      and not exists (
        select 1 from jsonb_each(d->'holidays') y(key, value)
        where y.key ~ '^\d{4}$' and y.key::int = hy.year
      );

    insert into holidays (household_id, holiday_date, name, optional, source)
    select hid,
           (h.key)::date,
           coalesce(nullif(h.value->>'name', ''), 'Holiday'),
           coalesce(cf_bool(h.value->>'optional'), false),
           case when h.value->>'source' in ('manual', 'published', 'computed')
                then h.value->>'source' else 'manual' end
    from jsonb_each(d->'holidays') y(key, value),
         jsonb_each(case when jsonb_typeof(y.value) = 'object'
                         then y.value else '{}'::jsonb end) h(key, value)
    where y.key ~ '^\d{4}$'
      -- Date-shaped keys only: a client may carry other bookkeeping keys in a
      -- year object, and they are not holidays.
      and h.key ~ '^\d{4}-\d{2}-\d{2}$'
      and jsonb_typeof(h.value) = 'object'
    on conflict (household_id, holiday_date) do update set
      name = excluded.name,
      optional = excluded.optional,
      source = excluded.source
    where holidays.name is distinct from excluded.name
       or holidays.optional is distinct from excluded.optional
       or holidays.source is distinct from excluded.source;

    delete from holidays x
    where x.household_id = hid
      and not exists (
        select 1
        from jsonb_each(d->'holidays') y(key, value),
             jsonb_each(case when jsonb_typeof(y.value) = 'object'
                             then y.value else '{}'::jsonb end) h(key, value)
        where y.key ~ '^\d{4}$'
          and h.key = to_char(x.holiday_date, 'YYYY-MM-DD')
      );
  end if;

  -- scalar settings (always upserted; marks the household as migrated) ----
  insert into household_settings as s
    (household_id, active_year, alert_threshold, dark_mode, forecast_horizon,
     ai_api_key, col_order, reg_filter, reg_filter_cats, reg_filter_scheds,
     reg_filter_status, dash_order, currency, locale, holiday_region,
     budget_col_order, debt_extra, debt_sim_excluded,
     dash_hidden_ids, deleted_copy_id_list, rollover_categories,
     -- debt_data is not in this list: a debt is a row in `debts` now. The
     -- column keeps its default on a new household and whatever it last held
     -- on an existing one, as the pre-migration backup.
     -- deleted_copy_ids / dash_hidden / rollover / activity are not here
     -- either: the text[] columns above and the activity_log table replaced
     -- them, and the old columns keep whatever they last held as the
     -- pre-migration backup.
     schema_version, updated_at, updated_by)
  values
    (hid,
     cf_int(d->>'activeYear'),
     cf_num(d->>'alertThreshold'),
     cf_bool(d->>'darkMode'),
     cf_int(d->>'forecastHorizon'),
     null,
     cf_text_array(d->'colOrder'),
     d->>'regFilter',
     cf_text_array(d->'regFilterCats'),
     cf_text_array(d->'regFilterScheds'),
     cf_text_array(d->'regFilterStatus'),
     cf_text_array(d->'dashOrder'),
     d->>'currency',
     d->>'locale',
     d->>'holidayRegion',
     cf_text_array(d->'budgetColOrder'),
     d->>'debtExtra',
     cf_text_array(d->'debtSimExcluded'),
     cf_truthy_keys(d->'dashHidden'),
     cf_truthy_keys(d->'deletedCopyIds'),
     -- budgetTargets._rollover is a per-category flag, not a per-month target,
     -- so it has no row in budget_targets to live in and is kept here.
     cf_truthy_keys(d->'budgetTargets'->'_rollover'),
     cf_int(d->>'schemaVersion'),
     now(),
     auth.uid())
  -- Every column below falls back to the existing stored value (s.*) when its
  -- JSON key is absent from the payload — e.g. an older client that predates a
  -- newer scalar setting — so a partial/stale payload can never null out
  -- another member's up-to-date setting, matching the "never wipe what a
  -- payload doesn't know about" guarantee the rest of this function enforces.
  on conflict (household_id) do update set
     active_year = case when d ? 'activeYear' then excluded.active_year else s.active_year end,
     alert_threshold = case when d ? 'alertThreshold' then excluded.alert_threshold else s.alert_threshold end,
     dark_mode = case when d ? 'darkMode' then excluded.dark_mode else s.dark_mode end,
     forecast_horizon = case when d ? 'forecastHorizon' then excluded.forecast_horizon else s.forecast_horizon end,
     col_order = case when d ? 'colOrder' then excluded.col_order else s.col_order end,
     reg_filter = case when d ? 'regFilter' then excluded.reg_filter else s.reg_filter end,
     reg_filter_cats = case when d ? 'regFilterCats' then excluded.reg_filter_cats else s.reg_filter_cats end,
     reg_filter_scheds = case when d ? 'regFilterScheds' then excluded.reg_filter_scheds else s.reg_filter_scheds end,
     reg_filter_status = case when d ? 'regFilterStatus' then excluded.reg_filter_status else s.reg_filter_status end,
     dash_hidden_ids = case when d ? 'dashHidden' then excluded.dash_hidden_ids else s.dash_hidden_ids end,
     dash_order = case when d ? 'dashOrder' then excluded.dash_order else s.dash_order end,
     currency = case when d ? 'currency' then excluded.currency else s.currency end,
     locale = case when d ? 'locale' then excluded.locale else s.locale end,
     holiday_region = case when d ? 'holidayRegion' then excluded.holiday_region else s.holiday_region end,
     budget_col_order = case when d ? 'budgetColOrder' then excluded.budget_col_order else s.budget_col_order end,
     debt_extra = case when d ? 'debtExtra' then excluded.debt_extra else s.debt_extra end,
     debt_sim_excluded = case when d ? 'debtSimExcluded' then excluded.debt_sim_excluded else s.debt_sim_excluded end,
     -- debt_data is deliberately absent here: see the insert list above.
     deleted_copy_id_list = case when d ? 'deletedCopyIds' then excluded.deleted_copy_id_list else s.deleted_copy_id_list end,
     rollover_categories = case when d ? 'budgetTargets' then excluded.rollover_categories else s.rollover_categories end,
     schema_version = case when d ? 'schemaVersion' then excluded.schema_version else s.schema_version end,
     updated_at = now(),
     updated_by = excluded.updated_by;
end $$;

-- Internal helpers are not part of the client API surface.
revoke execute on function cf_apply_household_payload(uuid, jsonb) from public, anon, authenticated;
revoke execute on function cf_payload_keys() from public, anon, authenticated;
revoke execute on function cf_payload_problems(jsonb, int) from public, anon, authenticated;
revoke execute on function cf_assert_payload_valid(jsonb) from public, anon, authenticated;
revoke execute on function cf_payload_meta_keys() from public, anon, authenticated;
revoke execute on function cf_payload_retired_keys() from public, anon, authenticated;
revoke execute on function cf_num(text, numeric) from public, anon, authenticated;
revoke execute on function cf_int(text, int) from public, anon, authenticated;
revoke execute on function cf_bigint(text, bigint) from public, anon, authenticated;
revoke execute on function cf_id(text) from public, anon, authenticated;
revoke execute on function cf_id_json(text) from public, anon, authenticated;
revoke execute on function cf_bool(text, boolean) from public, anon, authenticated;
revoke execute on function cf_date(text) from public, anon, authenticated;
revoke execute on function cf_ts(text) from public, anon, authenticated;
revoke execute on function cf_text_array(jsonb) from public, anon, authenticated;
revoke execute on function cf_int_array(jsonb) from public, anon, authenticated;
revoke execute on function cf_num_array(jsonb) from public, anon, authenticated;

-- Client RPCs -----------------------------------------------------------------

-- Resolve the calling user's household or raise. Internal.
create or replace function cf_my_household()
returns uuid
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  hid uuid;
begin
  select household_id into hid from household_members where user_id = auth.uid() and not disabled limit 1;
  if hid is null then
    raise exception 'You must belong to a household first.';
  end if;
  return hid;
end $$;
revoke execute on function cf_my_household() from public, anon, authenticated;

-- Per-field versions -----------------------------------------------------------
--
-- One row per household field (a key of cf_payload_keys()), stamped whenever a
-- save writes that field. The conflict check used to be one timestamp for the
-- whole household, so two members editing different things — one the goals,
-- one an entry — collided, and the loser was told to redo their change. With a
-- version per field, save_household_fields refuses only a field someone else
-- wrote since this device last saw it, and the client merges that field row
-- by row (lib/sync-merge.ts) before trying again.
--
-- It is also what other devices listen to: the table is in the Realtime
-- publication, so a partner's save reaches every open copy of the app within
-- seconds instead of on its next reload.
create table if not exists household_field_versions (
  household_id uuid not null references households(id) on delete cascade,
  field text not null,
  version timestamptz not null,
  updated_by uuid references auth.users(id) on delete set null,
  primary key (household_id, field)
);
alter table household_field_versions enable row level security;
drop policy if exists "member read household_field_versions" on household_field_versions;
create policy "member read household_field_versions" on household_field_versions
  for select using (is_household_member(household_id));
-- Realtime delivers a row change to a subscriber only through its RLS policy,
-- so members hear about their own household and nobody else's. The
-- publication exists on Supabase; a plain Postgres (the test database) has
-- none, and nothing here needs it.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public'
                       and tablename = 'household_field_versions') then
    execute 'alter publication supabase_realtime add table household_field_versions';
  end if;
end $$;

-- Stamps every household field present in d as written now, by the caller.
create or replace function cf_bump_field_versions(hid uuid, d jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  insert into household_field_versions as v (household_id, field, version, updated_by)
  -- clock_timestamp, not now(): two saves inside one transaction (a script, a
  -- test) must still get different versions.
  select hid, k, clock_timestamp(), auth.uid()
  from jsonb_object_keys(d) k
  where k = any (cf_payload_keys())
  on conflict (household_id, field) do update
    set version = excluded.version, updated_by = excluded.updated_by;
$$;

-- { field: version } for the household.
create or replace function cf_field_versions(hid uuid)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(jsonb_object_agg(field, version), '{}'::jsonb)
  from household_field_versions where household_id = hid;
$$;
revoke execute on function cf_bump_field_versions(uuid, jsonb) from public, anon, authenticated;
revoke execute on function cf_field_versions(uuid) from public, anon, authenticated;

-- Save the caller's full budget state into the normalized tables (atomic).
-- The app strips receipt images out of the payload before calling this;
-- receipts change through put_receipt / delete_receipt instead.
-- Kept (not dropped) alongside the 2-arg conflict-aware overload below so
-- an already-open browser tab, or an install that hasn't re-run this file
-- yet, keeps saving — just without conflict detection.
create or replace function save_household(p_data jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare hid uuid;
begin
  hid := cf_my_household();
  -- The one place a view-only member is stopped. Reading is untouched: they
  -- load the same household everyone else does, and see all of it.
  if not is_household_writer(hid) then
    raise exception 'This account has view-only access to the household.'
      using errcode = '42501';
  end if;
  perform cf_assert_payload_valid(p_data);
  perform cf_apply_household_payload(hid, p_data);
  perform cf_bump_field_versions(hid, p_data);
end $$;

-- Conflict-aware save (round-8 audit AR2): p_expected_saved_at is the
-- `savedAt` value the caller last got back from load_household(). If another
-- member's save has landed since — household_settings.updated_at no longer
-- matches — this raises instead of silently overwriting their change
-- (previously last-write-wins with no detection at all). The row is locked
-- for update first so two concurrent conflict-checked saves can't both pass
-- the check and then race each other into cf_apply_household_payload.
-- A null p_expected_saved_at (e.g. a save before any load ever completed)
-- skips the check, same as the 1-arg overload above. Returns the new
-- updated_at so the caller can track it for its next save.
create or replace function save_household(p_data jsonb, p_expected_saved_at timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
  current_saved_at timestamptz;
  new_saved_at timestamptz;
begin
  -- Same gate as the unchecked save. Placed in both rather than in
  -- cf_apply_household_payload, because the legacy-blob migration calls that
  -- one directly and has no auth.uid() to be a writer with.
  if not is_household_writer(hid) then
    raise exception 'This account has view-only access to the household.'
      using errcode = '42501';
  end if;
  select updated_at into current_saved_at
  from household_settings where household_id = hid for update;

  if p_expected_saved_at is not null and current_saved_at is not null
     and current_saved_at <> p_expected_saved_at then
    raise exception 'CONFLICT: household data changed since you last loaded it.';
  end if;

  perform cf_assert_payload_valid(p_data);
  perform cf_apply_household_payload(hid, p_data);
  perform cf_bump_field_versions(hid, p_data);

  select updated_at into new_saved_at
  from household_settings where household_id = hid;
  return new_saved_at;
end $$;

-- Save only the fields that changed, each checked against the version this
-- device last saw (save_household above checks one timestamp for everything).
--
-- p_data holds the changed fields (plus schemaVersion); p_base maps each of
-- them to the version the caller's copy was based on (null for a field it has
-- never seen a version of). A field someone else has written since is a
-- conflict: nothing is written, and the answer says which fields, so the
-- client can merge them row by row and send the result.
--
-- Returns { "versions": {...}, "savedAt": ts } when it saved, or
-- { "conflict": [fields], "versions": {...} } when it did not.
create or replace function save_household_fields(p_data jsonb, p_base jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
  clashes text[];
  saved_at timestamptz;
begin
  if not is_household_writer(hid) then
    raise exception 'This account has view-only access to the household.'
      using errcode = '42501';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Invalid payload: expected a JSON object.';
  end if;
  -- Saves are serialised per household. The settings row is what the older
  -- save_household locks, so the two can't interleave either; the households
  -- row covers a household that has never saved (no settings row yet).
  perform 1 from households where id = hid for update;
  perform 1 from household_settings where household_id = hid for update;

  select array_agg(k order by k) into clashes
  from jsonb_object_keys(p_data) k
  left join household_field_versions v on v.household_id = hid and v.field = k
  where k = any (cf_payload_keys())
    and v.version is distinct from cf_ts(coalesce(p_base, '{}'::jsonb)->>k);

  if clashes is not null then
    return jsonb_build_object('conflict', to_jsonb(clashes), 'versions', cf_field_versions(hid));
  end if;

  perform cf_assert_payload_valid(p_data);
  perform cf_apply_household_payload(hid, p_data);
  perform cf_bump_field_versions(hid, p_data);
  select updated_at into saved_at from household_settings where household_id = hid;
  return jsonb_build_object('versions', cf_field_versions(hid), 'savedAt', saved_at);
end $$;

-- Load the caller's full budget state, rebuilt from the normalized tables.
-- Returns { "data": <payload>, "receipts": [{ownerKey, mime, b64}, ...] }.
-- For a household that has never saved (no household_settings row) data is {},
-- so any not-yet-synced local data on the device is preserved and adopted.
-- p_receipt_bodies: false returns each receipt's key, type and fingerprint
-- without its image; the client fetches the images it lacks with
-- get_receipt(). The zero-argument load_household() below is the old
-- behaviour (every image, inline) and stays for tabs opened before this.
-- The household as the app loads it, for any household: load_household() for
-- the caller's own, and the nightly backup (cf_snapshot_households, below) for
-- each in turn. Internal: execute is revoked from every client role.
create or replace function cf_household_payload(hid uuid, p_receipt_bodies boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  payload jsonb;
  rcpts jsonb;
begin
  if not exists (select 1 from household_settings where household_id = hid) then
    return jsonb_build_object('data', '{}'::jsonb, 'receipts', '[]'::jsonb);
  end if;

  select jsonb_build_object(
    'entries', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', cf_id_json(e.id),
        'desc', e.description,
        'type', e.type,
        'amount', e.amount,
        'startDate', to_char(e.start_date, 'YYYY-MM-DD'),
        'repeats', e.repeats,
        'recurEvery', e.recur_every,
        'recurUnit', e.recur_unit,
        'recurDays', to_jsonb(e.recur_days),
        'recurNth', e.recur_nth,
        'bankingDay', e.banking_day,
        'accountId', e.account_id,
        'toAccountId', e.to_account_id,
        'recurEnd', coalesce(to_char(e.recur_end, 'YYYY-MM-DD'), ''),
        'category', e.category,
        'notes', e.notes,
        'monthlyAmounts', coalesce(to_jsonb(e.monthly_amounts), 'null'::jsonb),
        'userId', e.created_by,
        'transferDirection', e.transfer_direction,
        'copiedFrom', cf_id_json(e.copied_from)
      )) order by e.sort_order, e.id)
      from entries e where e.household_id = hid), '[]'::jsonb),
    'overridesByYr', coalesce((
      select jsonb_object_agg(w.year::text, w.ovs)
      from (
        select v.year,
               jsonb_object_agg(v.occurrence_id,
                 jsonb_strip_nulls(jsonb_build_object(
                   'desc', v.description,
                   'amount', v.amount,
                   'day', v.day,
                   'month', v.month,
                   'actualAmount', v.actual_amount,
                   '_by', v.updated_by,
                   -- false would read as an override that says "not skipped",
                   -- which is not the same as having no opinion.
                   'skipped', case when v.skipped then true end,
                   'notes', v.notes,
                   '_savedAt', v.saved_at
                 )) || jsonb_build_object('_history', coalesce((
                   -- strip_nulls on the record too, not just on `prev`: a
                   -- change made in a household of one has no author, and it
                   -- has to come back without a `by` rather than with a null.
                   select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                     'ts', hh.ts,
                     'by', hh.by_user,
                     'prev', jsonb_strip_nulls(jsonb_build_object(
                       'desc', hh.prev_description,
                       'amount', hh.prev_amount,
                       'day', hh.prev_day,
                       'month', hh.prev_month,
                       'actualAmount', hh.prev_actual_amount,
                       'skipped', hh.prev_skipped,
                       'notes', hh.prev_notes,
                       '_savedAt', hh.prev_saved_at,
                       '_by', hh.prev_by
                     ))
                   )) order by hh.seq)
                   from entry_override_history hh
                   where hh.household_id = v.household_id
                     and hh.year = v.year and hh.occurrence_id = v.occurrence_id
                 ), '[]'::jsonb))) as ovs
        from entry_overrides v where v.household_id = hid
        group by v.year
      ) w), '{}'::jsonb),
    'categories', coalesce((
      select jsonb_agg(to_jsonb(c.name) order by c.sort_order)
      from categories c where c.household_id = hid), '[]'::jsonb),
    -- Never emitted empty: a household with no accounts row is one that has
    -- not saved since accounts existed, and the client's own migration gives
    -- it the single default account rather than rendering against nothing.
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'kind', a.kind, 'opening', a.opening)
                       order by a.sort_order)
      from accounts a where a.household_id = hid), '[]'::jsonb),
    'categoryColors', coalesce((
      select jsonb_object_agg(c.name, c.color)
      from categories c where c.household_id = hid and c.color is not null), '{}'::jsonb),
    'categoryTaxTags', coalesce((
      select jsonb_object_agg(c.name, c.tax_tag)
      from categories c where c.household_id = hid and c.tax_tag is not null), '{}'::jsonb),
    'sharedItems', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cf_id_json(i.id),
        'kind', i.kind,
        'date', coalesce(to_char(i.day, 'YYYY-MM-DD'), ''),
        'desc', i.description,
        'amount', i.amount,
        'paidBy', i.paid_by,
        'shares', coalesce((
          select jsonb_agg(jsonb_build_object('person', sh.person, 'amount', sh.amount) order by sh.sort_order, sh.person)
          from shared_shares sh where sh.household_id = hid and sh.item_id = i.id), '[]'::jsonb),
        'occurrenceId', coalesce(i.occurrence_id, ''),
        'note', i.note
      ) order by i.sort_order, i.id)
      from shared_items i where i.household_id = hid), '[]'::jsonb),
    'taxRooms', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cf_id_json(r.id),
        'owner', r.owner,
        'kind', r.kind,
        'year', r.year,
        'room', r.room,
        'contributed', r.contributed,
        'category', r.category,
        'note', r.note
      ) order by r.sort_order, r.id)
      from tax_rooms r where r.household_id = hid), '[]'::jsonb),
    'yearConfigs', coalesce((
      select jsonb_agg(jsonb_build_object('year', y.year, 'openingBalance', y.opening_balance)
                       order by y.year)
      from year_configs y where y.household_id = hid), '[]'::jsonb),
    'budgetTargets', coalesce((
      select jsonb_object_agg(w.k, w.m)
      from (
        select b.year::text || ':' || b.month as k,
               jsonb_object_agg(b.category, b.amount) as m
        from budget_targets b where b.household_id = hid
        group by b.year, b.month
      ) w), '{}'::jsonb)
      -- The per-category rollover flags ride inside budgetTargets under a
      -- reserved key, alongside the "YYYY:M" ones.
      || case when coalesce(array_length((select s2.rollover_categories from household_settings s2 where s2.household_id = hid), 1), 0) > 0
              then jsonb_build_object('_rollover', (select cf_keys_true(s2.rollover_categories) from household_settings s2 where s2.household_id = hid))
              else '{}'::jsonb end,
    'templates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'desc', t.description,
        'type', t.type,
        'amount', t.amount,
        'category', t.category,
        'repeats', t.repeats,
        'recurEvery', t.recur_every,
        'recurUnit', t.recur_unit,
        'recurDays', to_jsonb(t.recur_days),
        'notes', t.notes
      ) order by t.sort_order)
      from templates t where t.household_id = hid), '[]'::jsonb),
    'completed', coalesce((
      select jsonb_object_agg(co.occurrence_id, to_jsonb(true))
      from completed_occurrences co where co.household_id = hid), '{}'::jsonb),
    'assets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cf_id_json(a.id),
        'name', a.name,
        'kind', a.kind,
        'value', a.value,
        'asOf', coalesce(to_char(a.as_of, 'YYYY-MM-DD'), ''),
        'note', a.note,
        'createdAt', a.created_at
      ) order by a.sort_order, a.id)
      from assets a where a.household_id = hid), '[]'::jsonb),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cf_id_json(g.id),
        'name', g.name,
        'target', g.target,
        'saved', g.saved,
        'monthly', g.monthly,
        'targetDate', coalesce(to_char(g.target_date, 'YYYY-MM-DD'), ''),
        'entryId', cf_id_json(g.entry_id),
        'payoutEntryId', cf_id_json(g.payout_entry_id),
        'repeatMonths', g.repeat_months,
        'createdAt', g.created_at
      ) order by g.sort_order, g.id)
      from goals g where g.household_id = hid), '[]'::jsonb),
    -- Years come from holiday_years *unioned with* the years present in
    -- holidays, so a date inserted straight into the table (the SQL editor,
    -- a script) still reaches the app instead of sitting there invisible.
    'holidays', coalesce((
      select jsonb_object_agg(y.year::text, coalesce((
        select jsonb_object_agg(
                 to_char(h.holiday_date, 'YYYY-MM-DD'),
                 jsonb_build_object('name', h.name, 'optional', h.optional, 'source', h.source))
        from holidays h
        where h.household_id = hid
          and extract(year from h.holiday_date)::int = y.year), '{}'::jsonb))
      from (
        select hy.year from holiday_years hy where hy.household_id = hid
        union
        select extract(year from h2.holiday_date)::int
        from holidays h2 where h2.household_id = hid
      ) y), '{}'::jsonb)
  ) || coalesce((
    select jsonb_strip_nulls(jsonb_build_object(
      'activeYear', s.active_year,
      'alertThreshold', s.alert_threshold,
      -- darkMode, forecastHorizon, the two column orders, the dashboard's
      -- hidden panels and order, and the Entries filters are each member's
      -- own now: load_my_preferences(), not this.
      -- aiApiKey is deliberately absent: retired in schema v8 (see
      -- cf_payload_retired_keys) because household_settings is readable by
      -- every member. The client ignores the key, but it was still leaving the
      -- database on every load.
      'currency', s.currency,
      'locale', s.locale,
      'holidayRegion', s.holiday_region,
      -- coalesced, not left null: load_household strips nulls out of the
      -- payload, and a stripped key is a key the client never sees — which
      -- schema-test.sql rightly calls "accepts but never emits". '100' is the
      -- same default the client starts from, so a household that has never
      -- touched the slider reads the same either way.
      'debtExtra', coalesce(s.debt_extra, '100'),
      'debtSimExcluded', to_jsonb(s.debt_sim_excluded),
      -- Newest first, the order the client keeps it in and the order the
      -- Activity page reads. jsonb_strip_nulls so a record logged by a
      -- household of one comes back without a `by` it never had, and a line
      -- with no saved version without a `ref` (strip_nulls is recursive, so a
      -- version's absent fields stay absent too; the client sends a ref with
      -- its nulls already stripped, so the round trip is exact).
      'activity', coalesce((
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', cf_id_json(l.id),
          'at', l.at,
          'by', l.by_user,
          'kind', l.kind,
          'what', l.what,
          'ref', (select jsonb_build_object(
                    'entryId', cf_id_json(v.entry_id),
                    'op', v.op,
                    'snap', case when v.snap_id is not null then jsonb_build_object(
                      'id', cf_id_json(v.snap_id),
                      'desc', v.description,
                      'type', v.type,
                      'amount', v.amount,
                      'startDate', to_char(v.start_date, 'YYYY-MM-DD'),
                      'repeats', v.repeats,
                      'recurEvery', v.recur_every,
                      'recurUnit', v.recur_unit,
                      'recurDays', to_jsonb(v.recur_days),
                      'recurNth', v.recur_nth,
                      'bankingDay', v.banking_day,
                      'accountId', v.account_id,
                      'toAccountId', v.to_account_id,
                      'recurEnd', to_char(v.recur_end, 'YYYY-MM-DD'),
                      'category', v.category,
                      'notes', v.notes,
                      'monthlyAmounts', to_jsonb(v.monthly_amounts),
                      'userId', v.created_by,
                      'transferDirection', v.transfer_direction,
                      'copiedFrom', cf_id_json(v.copied_from)
                    ) end)
                  from entry_versions v where v.household_id = hid and v.activity_id = l.id)
        )) order by l.at desc nulls last, l.id desc)
        from activity_log l where l.household_id = hid), '[]'::jsonb),
      -- Rebuilt from the debts table, not read back out of the legacy jsonb
      -- column beside it. jsonb_strip_nulls is what makes the round trip
      -- exact: a debt saved with only a balance and a rate comes back with
      -- only a balance and a rate, rather than gaining an empty label and a
      -- null payment it never had.
      'debtData', coalesce((
        select jsonb_object_agg(t.key, jsonb_strip_nulls(jsonb_build_object(
          'label', t.label,
          'balance', t.balance,
          'rate', t.rate,
          'payment', t.payment,
          'hidden', t.hidden
        )))
        from debts t where t.household_id = hid), '{}'::jsonb),
      'deletedCopyIds', cf_keys_true(s.deleted_copy_id_list),
      'schemaVersion', s.schema_version,
      'savedAt', s.updated_at
    ))
    from household_settings s where s.household_id = hid), '{}'::jsonb)
  into payload;

  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'ownerKey', r.owner_key,
           'mime', r.mime,
           'sig', r.sig,
           'b64', case when p_receipt_bodies then replace(encode(r.data, 'base64'), e'\n', '') end
         ))), '[]'::jsonb)
  into rcpts
  from receipts r where r.household_id = hid;

  return jsonb_build_object('data', payload, 'receipts', rcpts, 'versions', cf_field_versions(hid));
end $$;

create or replace function load_household(p_receipt_bodies boolean)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$ select cf_household_payload(cf_my_household(), p_receipt_bodies); $$;

create or replace function load_household()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$ select load_household(true); $$;

-- One receipt image, for a device that holds the manifest but not the picture.
-- Reading, so any member — a viewer included — may; only within the caller's
-- own household. Null when there is no such receipt (deleted since the load).
create or replace function get_receipt(p_owner_key text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
           'ownerKey', r.owner_key,
           'mime', r.mime,
           'sig', r.sig,
           'b64', replace(encode(r.data, 'base64'), e'\n', ''))
  from receipts r
  where r.household_id = cf_my_household() and r.owner_key = p_owner_key;
$$;

-- Store (insert or replace) one receipt image for the caller's household.
-- p_b64 is the raw base64 image data (no data: URL prefix). Only
-- per-occurrence keys are accepted — receipts always belong to a single
-- dated instance, never to a whole (possibly repeating) entry.
create or replace function put_receipt(p_owner_key text, p_mime text, p_b64 text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
begin
  if not is_household_writer(cf_my_household()) then
    raise exception 'This account has view-only access to the household.'
      using errcode = '42501';
  end if;
  if p_owner_key is null or p_owner_key !~ '^override:' then
    raise exception 'Invalid receipt owner key: receipts are per-occurrence (override:<year>:<occurrenceId>).';
  end if;
  insert into receipts (household_id, owner_key, mime, data, sig)
  values (hid, p_owner_key, coalesce(nullif(p_mime, ''), 'image/jpeg'), decode(p_b64, 'base64'),
          encode(sha256(decode(p_b64, 'base64')), 'hex'))
  on conflict (household_id, owner_key)
    do update set mime = excluded.mime, data = excluded.data, sig = excluded.sig, updated_at = now();
end $$;

create or replace function delete_receipt(p_owner_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_household_writer(cf_my_household()) then
    raise exception 'This account has view-only access to the household.'
      using errcode = '42501';
  end if;
  delete from receipts where household_id = cf_my_household() and owner_key = p_owner_key;
end $$;

-- Live calendar link RPCs ------------------------------------------------------

-- Turns the link on, or with p_rotate makes a new one (the old URL stops
-- working at once). Returns the token: two v4 UUIDs' hex, 64 characters and
-- 244 random bits — gen_random_uuid is core Postgres, where pgcrypto's
-- gen_random_bytes is an extension that may sit outside this search_path.
create or replace function enable_calendar_feed(p_include_income boolean default false, p_rotate boolean default false)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
  tok text;
begin
  if hid is null or not is_household_writer(hid) then
    raise exception 'Only a member who can edit the budget can turn on the calendar link.'
      using errcode = '42501';
  end if;
  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into calendar_feeds (household_id, token, include_income)
  values (hid, tok, coalesce(p_include_income, false))
  on conflict (household_id) do update set
    token = case when p_rotate then excluded.token else calendar_feeds.token end,
    include_income = excluded.include_income,
    updated_at = now();
  return (select token from calendar_feeds where household_id = hid);
end $$;

-- Publishes the calendar text. Does nothing while the link is off, so a tab
-- that missed the switch cannot turn it back on.
create or replace function save_calendar_feed(p_ics text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
begin
  if hid is null or not is_household_writer(hid) then
    return false;
  end if;
  if p_ics is null or p_ics !~ '^BEGIN:VCALENDAR' then
    raise exception 'That is not a calendar.';
  end if;
  update calendar_feeds set ics = p_ics, updated_at = now() where household_id = hid;
  return found;
end $$;

create or replace function disable_calendar_feed()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
begin
  if hid is null or not is_household_writer(hid) then
    raise exception 'Only a member who can edit the budget can turn off the calendar link.'
      using errcode = '42501';
  end if;
  delete from calendar_feeds where household_id = hid;
end $$;

-- Push notification RPCs -------------------------------------------------------

-- Register (or re-register) this browser's push subscription. Upserting on the
-- endpoint means a device that re-subscribes with the same endpoint updates in
-- place, and one whose endpoint rotated simply adds a new row — the old one is
-- pruned by the sender the first time the push service rejects it with 404/410.
create or replace function save_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_timezone text,
  p_notify_hour int
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
begin
  if coalesce(p_endpoint, '') = '' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'A push subscription needs an endpoint and both keys.';
  end if;
  insert into push_subscriptions (endpoint, household_id, user_id, p256dh, auth, timezone, notify_hour)
  values (
    p_endpoint, hid, auth.uid(), p_p256dh, p_auth,
    coalesce(nullif(p_timezone, ''), 'UTC'),
    least(23, greatest(0, coalesce(p_notify_hour, 8)))
  )
  on conflict (endpoint) do update set
    -- Re-key to the caller: if someone moved households (or a shared device
    -- changed hands), the subscription must follow them, not keep delivering
    -- the old household's balances.
    household_id = excluded.household_id,
    user_id = excluded.user_id,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    timezone = excluded.timezone,
    notify_hour = excluded.notify_hour,
    failure_count = 0,
    updated_at = now();
end $$;

create or replace function delete_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
end $$;

-- Replace the household's whole upcoming-alert schedule. The rows are fully
-- derived from budget data, so a wholesale swap is both simpler and less
-- error-prone than diffing — and it means a deleted bill's alert disappears
-- rather than lingering.
create or replace function save_notification_schedule(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
  n int;
begin
  delete from notification_schedule where household_id = hid;
  insert into notification_schedule (household_id, for_date, kind, occurrence_id, title, body, url)
  select
    hid,
    cf_date(r->>'for_date'),
    r->>'kind',
    coalesce(r->>'occurrence_id', ''),
    coalesce(r->>'title', 'CashFlow'),
    coalesce(r->>'body', ''),
    -- A relative path inside the app only: the service worker opens this on
    -- click, and an editor must not be able to point it at another site.
    case when coalesce(r->>'url', '') ~ '^\./[A-Za-z0-9_./?#=&%-]*$' then r->>'url' else './' end
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r
  where cf_date(r->>'for_date') is not null
    and coalesce(r->>'kind', '') <> ''
  -- The client builds one row per (date, kind, occurrence); this guards
  -- against a duplicate slipping through and aborting the whole publish.
  on conflict (household_id, for_date, kind, occurrence_id) do nothing;
  get diagnostics n = row_count;

  -- The bills inside each digest, as rows. Only those whose parent row
  -- actually landed above — the on-conflict-do-nothing means a duplicate in
  -- the input has no schedule row to hang off.
  insert into notification_schedule_items
    (household_id, for_date, kind, occurrence_id, seq, entry_id, description, cents)
  select hid, cf_date(r->>'for_date'), r->>'kind', coalesce(r->>'occurrence_id', ''),
         i.ord, i.value->>'id', coalesce(i.value->>'desc', ''),
         coalesce(cf_num(i.value->>'cents'), 0)
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(r->'items') = 'array' then r->'items' else '[]'::jsonb end
  ) with ordinality i(value, ord)
  where exists (
    select 1 from notification_schedule ns
    where ns.household_id = hid and ns.for_date = cf_date(r->>'for_date')
      and ns.kind = r->>'kind' and ns.occurrence_id = coalesce(r->>'occurrence_id', ''))
  on conflict (household_id, for_date, kind, occurrence_id, seq) do nothing;

  return n;
end $$;

-- The AI API key is no longer synced (see HOUSEHOLD_SYNCED_FIELDS in
-- src/lib/household-sync.js): it's a personal credential with its own billing,
-- and every household member can read household_settings. Clear any value a
-- previous version stored. The column is kept rather than dropped so older
-- clients that still send the field don't error; cf_apply_household_payload
-- ignores it now.
update household_settings set ai_api_key = null where ai_api_key is not null;

-- Household lifecycle RPCs ----------------------------------------------------

-- Called once, right after a brand-new user's first sign-in, if they don't
-- already belong to a household. Creates the household and makes the caller its
-- owner. (No data rows are seeded — the first save creates them, which also
-- lets any local-only data on the device be adopted into the household.)
create or replace function create_household(p_full_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid;
begin
  if exists (select 1 from household_members where user_id = auth.uid()) then
    raise exception 'You already belong to a household.';
  end if;
  insert into households(name) values ('My Household') returning id into hid;
  insert into household_members(household_id, user_id, full_name, role)
    values (hid, auth.uid(), coalesce(p_full_name, ''), 'owner');
  return hid;
end;
$$;

-- Called by an existing household member to generate a short code another
-- family member can redeem to join the same household.
create or replace function create_invite()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid;
  code text;
begin
  select household_id into hid from household_members where user_id = auth.uid() and not disabled limit 1;
  if hid is null then
    raise exception 'You must belong to a household first.';
  end if;
  -- Only someone who can write may bring someone in. join_household() seats
  -- the newcomer as an ordinary member, which is a writer, so an invite from a
  -- view-only member was a way for them to grant write access to a second
  -- account of their own — a viewer promoting themselves by proxy.
  if not is_household_writer(hid) then
    raise exception 'View-only members cannot invite people to the household.'
      using errcode = '42501';
  end if;
  -- Randomness from gen_random_uuid(), which is core Postgres from 13 on and
  -- is a CSPRNG. It used to come from pgcrypto's gen_random_bytes(), and that
  -- is what broke inviting in production: Supabase installs pgcrypto in the
  -- `extensions` schema, `create extension if not exists` will not move an
  -- extension that is already installed, and this function's search_path is
  -- public. The schema deployed, the function compiled, and the call failed
  -- only when somebody pressed the button. Depending on no extension at all
  -- is a smaller thing to get wrong than depending on one being reachable.
  --
  -- random() would also need no extension and is not an option: it is a
  -- seeded PRNG whose output is predictable from prior draws, which is not a
  -- property you want guarding access to a household's financial history.
  --
  -- Base32-ish alphabet with I/O/0/1 removed so codes survive being read
  -- aloud or typed from a photo. 8 chars over 32 symbols = ~40 bits. The byte
  -- positions skip 6 and 8, which carry a v4 UUID's version and variant bits
  -- rather than randomness, and the ordering is explicit because string_agg
  -- has no defined order without one.
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + (get_byte(u, b) % 32), 1), '' order by b)
    into code
    from (select uuid_send(gen_random_uuid()) as u) g, unnest(array[0,1,2,3,4,5,7,9]) as b;
  insert into household_invites(code, household_id, created_by) values (code, hid, auth.uid());
  return code;
end;
$$;

-- Called by a brand-new (or household-less) user with a code someone shared
-- with them, to join that household.
create or replace function join_household(p_code text, p_full_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid;
begin
  if exists (select 1 from household_members where user_id = auth.uid()) then
    raise exception 'You already belong to a household.';
  end if;
  -- Claim the code and read its household in one statement. A select and a
  -- later update let two people redeem the same code at once: both read it
  -- unused, both joined. The `used_by is null` guard on the update itself is
  -- what makes a code single-use.
  --
  -- The inviter has to still be able to write *now*, not only when the code
  -- was made: a code minted by a member who has since been made view-only or
  -- disabled would otherwise still seat a writer (see create_invite).
  update household_invites i set used_by = auth.uid(), used_at = now()
    where i.code = upper(p_code) and i.used_by is null and i.expires_at > now()
      and exists (
        select 1 from household_members m
        where m.household_id = i.household_id and m.user_id = i.created_by
          and m.role is distinct from 'viewer' and not m.disabled)
    returning i.household_id into hid;
  if hid is null then
    raise exception 'Invite code not found or expired.';
  end if;
  insert into household_members(household_id, user_id, full_name)
    values (hid, auth.uid(), coalesce(p_full_name, ''));
  return hid;
end;
$$;

-- One-time data migration -----------------------------------------------------
-- Copies each household's legacy JSONB blob into the normalized tables.
-- Runs only for households that have blob data but no household_settings row
-- (i.e. not yet migrated), so this whole file stays safe to re-run.
-- The household_data blob itself is left untouched as a backup.

-- The per-household step, as a function rather than inline in the loop below,
-- so supabase/schema-test.sql can exercise it on a household it seeds itself.
-- Losing the schema version here corrupts every amount in the household on the
-- next load (see below), which is not a thing to leave untested.
create or replace function cf_migrate_legacy_household(hid uuid, d jsonb, legacy_version int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  stale_keys text[];
begin
  -- A blob is a historical shape, written by whatever version of the app was
  -- current at the time, so it can carry keys this schema has never had a
  -- place for. cf_apply_household_payload refuses those on a live save (they
  -- mean the client is ahead of the database), but here they only mean the
  -- blob is old — so strip them and say what was skipped rather than aborting
  -- the upgrade. The blob itself is kept, so nothing is destroyed either way.
  select array_agg(k order by k) into stale_keys
  from jsonb_object_keys(d) k
  where not (k = any (cf_payload_keys()))
    and not (k = any (cf_payload_meta_keys()))
    and not (k = any (cf_payload_retired_keys()));

  if stale_keys is not null then
    raise notice 'Household %: legacy blob carries % which this schema has no place for; skipping those and migrating the rest.',
      hid, array_to_string(stale_keys, ', ');
  end if;

  perform cf_apply_household_payload(
    hid,
    (d - coalesce(stale_keys, '{}'::text[]))
      -- The version is NOT necessarily inside the blob: the legacy store kept
      -- it in household_data.schema_version, beside the data, and a blob
      -- written before the client started stamping it has no such key. Drop it
      -- and household_settings.schema_version ends up null, which
      -- load_household() strips out of the payload, which the client reads as
      -- "no version, so pre-v8 dollars" — and it multiplies every entry,
      -- opening balance, budget target, goal, template and alert threshold by
      -- 100 on the next load, then autosaves that back.
      --
      -- The blob's own stamp wins when it has one; the column is the fallback;
      -- and when neither has a version it stays null, which is then the truth,
      -- because a blob predating both really is pre-v8 data the client should
      -- convert.
      || case when (d ? 'schemaVersion') or legacy_version is null
              then '{}'::jsonb
              else jsonb_build_object('schemaVersion', legacy_version) end);
end $$;
revoke all on function cf_migrate_legacy_household(uuid, jsonb, int) from public, anon, authenticated;

do $$
declare
  r record;
  migrated int := 0;
begin
  for r in
    select hd.household_id, hd.data, hd.schema_version
    from household_data hd
    where jsonb_typeof(hd.data) = 'object'
      and hd.data <> '{}'::jsonb
      and not exists (select 1 from household_settings s
                      where s.household_id = hd.household_id)
  loop
    perform cf_migrate_legacy_household(r.household_id, r.data, r.schema_version);
    migrated := migrated + 1;
    raise notice 'Migrated household % (% entries, % receipts extracted)',
      r.household_id,
      (select count(*) from entries e where e.household_id = r.household_id),
      (select count(*) from receipts rc where rc.household_id = r.household_id);
  end loop;
  if migrated = 0 then
    raise notice 'No households needed migration (already migrated or no legacy data).';
  else
    raise notice 'Migration complete: % household(s) migrated. The legacy household_data table was kept as a backup.', migrated;
  end if;
end $$;

-- Unpack each override's edit history out of entry_overrides.history into
-- rows. The nested `_history` inside each `prev` is dropped: it was a copy of
-- the same log one step earlier, which is what made the column grow with the
-- square of the edits.
do $$
begin
  if not exists (select 1 from cf_migrations where name = 'override_history_blob_to_rows') then
    insert into entry_override_history (household_id, year, occurrence_id, seq, ts, by_user,
      prev_description, prev_amount, prev_day, prev_month, prev_actual_amount,
      prev_skipped, prev_notes, prev_saved_at, prev_by)
    select v.household_id, v.year, v.occurrence_id, h.ord,
           cf_ts(h.value->>'ts'),
           cf_uuid(h.value->>'by'),
           h.value->'prev'->>'desc',
           cf_num(h.value->'prev'->>'amount'),
           cf_int(h.value->'prev'->>'day'),
           cf_int(h.value->'prev'->>'month'),
           cf_num(h.value->'prev'->>'actualAmount'),
           cf_bool(h.value->'prev'->>'skipped'),
           h.value->'prev'->>'notes',
           cf_ts(h.value->'prev'->>'_savedAt'),
           cf_uuid(h.value->'prev'->>'_by')
    from entry_overrides v
    cross join lateral jsonb_array_elements(v.history) with ordinality h(value, ord)
    where jsonb_typeof(v.history) = 'array'
    on conflict (household_id, year, occurrence_id, seq) do nothing;
    insert into cf_migrations (name) values ('override_history_blob_to_rows');
    raise notice 'overrides: edit history unpacked out of entry_overrides.history into rows.';
  end if;
end $$;

-- Unpack the activity log out of household_settings.activity into rows. Down
-- here rather than beside the column it replaces because it needs cf_id, cf_ts
-- and cf_uuid, and those are defined further down this file than the table
-- definitions are.
do $$
begin
  if not exists (select 1 from cf_migrations where name = 'activity_blob_to_rows') then
    insert into activity_log (household_id, id, at, by_user, kind, what)
    select s.household_id,
           cf_id(a.value->>'id'),
           cf_ts(a.value->>'at'),
           cf_uuid(a.value->>'by'),
           a.value->>'kind',
           a.value->>'what'
    from household_settings s
    cross join lateral jsonb_array_elements(s.activity) a(value)
    where jsonb_typeof(s.activity) = 'array'
      and cf_id(a.value->>'id') is not null
    on conflict (household_id, id) do nothing;
    insert into cf_migrations (name) values ('activity_blob_to_rows');
    raise notice 'activity: the log was unpacked out of household_settings.activity into activity_log.';
  end if;
end $$;

-- Unpack the legacy debt_data blob into the debts table, once per household.
--
-- Gated on debts_migrated_at rather than on "the household has no debt rows",
-- because this file is the documented upgrade procedure and gets re-run: a
-- household that has since deleted its last debt would otherwise have it
-- handed back every time. The blob itself is left alone as the backup.
do $$
declare moved int := 0;
begin
  insert into debts (household_id, key, sort_order, label, balance, rate, payment, hidden)
  select s.household_id,
         x.key,
         x.ord,
         nullif(x.value->>'label', ''),
         cf_num(x.value->>'balance'),
         cf_num(x.value->>'rate'),
         cf_num(x.value->>'payment'),
         case when x.value ? 'hidden' then (x.value->>'hidden')::boolean end
  from household_settings s
  cross join lateral jsonb_each(s.debt_data) with ordinality x(key, value, ord)
  where s.debts_migrated_at is null
    and jsonb_typeof(s.debt_data) = 'object'
    and jsonb_typeof(x.value) = 'object'
  on conflict (household_id, key) do nothing;
  get diagnostics moved = row_count;

  update household_settings set debts_migrated_at = now() where debts_migrated_at is null;
  if moved = 0 then
    raise notice 'debts: nothing to unpack (already migrated, or no legacy debt data).';
  else
    raise notice 'debts: unpacked % debt(s) out of the legacy blob into the debts table.', moved;
  end if;
end $$;

-- Repair: households migrated before the line above learned to carry the
-- version across have a null household_settings.schema_version. load_household()
-- strips a null out of the payload, and the client reads a payload with no
-- schemaVersion as pre-v8 dollar amounts — so it multiplies every entry,
-- opening balance, budget target, goal, template and alert threshold by 100 on
-- the next load, then autosaves that back. The legacy blob is kept as a backup
-- and still has the real version, so take it from there.
update household_settings s
   set schema_version = hd.schema_version
  from household_data hd
 where hd.household_id = s.household_id
   and s.schema_version is null
   and hd.schema_version is not null;

-- Receipts are per-occurrence only: re-key any legacy entry-level receipts
-- ('entry:<id>', from blob data migrated before this rule) onto the entry's
-- start-date occurrence, creating the matching entry_overrides row so the app
-- picks the image up. If that occurrence already has its own receipt, the
-- per-occurrence one wins and the entry-level copy is dropped. Idempotent:
-- after one run no 'entry:%' receipts remain.
do $$
declare
  r record;
  yr int;
  occ text;
  tgt text;
  moved int := 0;
begin
  for r in
    select rc.id as receipt_id, rc.household_id, e.id as entry_id, e.start_date
    from receipts rc
    join entries e
      on e.household_id = rc.household_id
     and rc.owner_key = 'entry:' || e.id
  loop
    yr := extract(year from r.start_date)::int;
    occ := r.entry_id || '-' || yr || '-'
        || (extract(month from r.start_date)::int - 1) || '-'
        || extract(day from r.start_date)::int;
    tgt := 'override:' || yr || ':' || occ;
    if exists (select 1 from receipts x
               where x.household_id = r.household_id and x.owner_key = tgt) then
      delete from receipts where id = r.receipt_id;
    else
      insert into entry_overrides (household_id, year, occurrence_id)
      values (r.household_id, yr, occ)
      on conflict (household_id, year, occurrence_id) do nothing;
      update receipts set owner_key = tgt, updated_at = now() where id = r.receipt_id;
      moved := moved + 1;
    end if;
  end loop;
  delete from receipts where owner_key like 'entry:%';
  if moved > 0 then
    raise notice 'Re-keyed % entry-level receipt(s) to their start-date occurrence.', moved;
  end if;
end $$;

-- Per-member preferences -------------------------------------------------------
--
-- How each person likes to look at the household: their theme, the forecast
-- window, the column order of the two grids, which dashboard panels they hide
-- and in what order, and the Entries filters. These used to be household
-- fields — columns on household_settings — so switching to dark mode, or
-- filtering Entries to "unpaid", changed every other member's screen on their
-- next load. They were put there so a preference would follow you to your
-- phone, which is right; following your partner to theirs is not.
--
-- So they are keyed by member here. Each person reads and writes only their own
-- row, on every device they sign in on. They are not household data: a
-- view-only member keeps preferences like anyone else, which is why the save
-- below asks for membership, not is_household_writer.
--
-- The household_settings columns stay, as the source the rows below are seeded
-- from; the payload keys that fed them are retired (cf_payload_retired_keys), so
-- an old tab that still sends them is accepted and nothing reads them back.
create table if not exists member_preferences (
  household_id uuid not null references households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dark_mode boolean,
  forecast_horizon int,
  col_order text[],
  budget_col_order text[],
  dash_hidden_ids text[],
  dash_order text[],
  reg_filter text,
  reg_filter_cats text[],
  reg_filter_scheds text[],
  reg_filter_status text[],
  updated_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
alter table member_preferences enable row level security;
drop policy if exists "read own preferences" on member_preferences;
create policy "read own preferences" on member_preferences
  for select using (user_id = auth.uid() and is_household_member(household_id));

-- The keys a preferences object may carry, in the client's names. The client
-- declares the same list as MEMBER_PREF_FIELDS in src/lib/household-sync.js,
-- and tests/payload-fields.mjs fails if the two disagree.
create or replace function cf_member_pref_keys()
returns text[] language sql immutable as $$
  select array[
    'darkMode', 'forecastHorizon', 'colOrder', 'budgetColOrder', 'dashHidden',
    'dashOrder', 'regFilter', 'regFilterCats', 'regFilterScheds', 'regFilterStatus'
  ]::text[];
$$;

-- Saves the caller's own preferences. Only the keys present are written, so a
-- client that sends one changed field leaves the rest alone; an unknown key is
-- refused, as it is in save_household, so a client newer than the database
-- fails loudly instead of losing the field.
create or replace function save_my_preferences(p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_my_household();
  bad text[];
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Preferences must be an object.';
  end if;
  select array_agg(k) into bad
    from jsonb_object_keys(p) k where k <> all (cf_member_pref_keys());
  if bad is not null then
    raise exception 'Unknown preference key(s): % — re-run supabase/schema.sql.', array_to_string(bad, ', ');
  end if;
  insert into member_preferences as mp (household_id, user_id) values (hid, auth.uid())
    on conflict (household_id, user_id) do nothing;
  update member_preferences mp set
    dark_mode         = case when p ? 'darkMode'        then cf_bool(p->>'darkMode')              else mp.dark_mode end,
    forecast_horizon  = case when p ? 'forecastHorizon' then cf_int(p->>'forecastHorizon')        else mp.forecast_horizon end,
    col_order         = case when p ? 'colOrder'        then cf_text_array(p->'colOrder')         else mp.col_order end,
    budget_col_order  = case when p ? 'budgetColOrder'  then cf_text_array(p->'budgetColOrder')   else mp.budget_col_order end,
    dash_hidden_ids   = case when p ? 'dashHidden'      then cf_truthy_keys(p->'dashHidden')      else mp.dash_hidden_ids end,
    dash_order        = case when p ? 'dashOrder'       then cf_text_array(p->'dashOrder')        else mp.dash_order end,
    reg_filter        = case when p ? 'regFilter'       then p->>'regFilter'                      else mp.reg_filter end,
    reg_filter_cats   = case when p ? 'regFilterCats'   then cf_text_array(p->'regFilterCats')    else mp.reg_filter_cats end,
    reg_filter_scheds = case when p ? 'regFilterScheds' then cf_text_array(p->'regFilterScheds')  else mp.reg_filter_scheds end,
    reg_filter_status = case when p ? 'regFilterStatus' then cf_text_array(p->'regFilterStatus')  else mp.reg_filter_status end,
    updated_at = now()
  where mp.household_id = hid and mp.user_id = auth.uid();
end $$;

-- The caller's own preferences, in the client's names. Unset fields are
-- stripped rather than sent as null, so the client keeps its own default for
-- anything this member has never chosen.
create or replace function load_my_preferences()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  hid uuid := cf_my_household();
  out jsonb;
begin
  select jsonb_strip_nulls(jsonb_build_object(
      'darkMode', mp.dark_mode,
      'forecastHorizon', mp.forecast_horizon,
      'colOrder', to_jsonb(mp.col_order),
      'budgetColOrder', to_jsonb(mp.budget_col_order),
      'dashHidden', case when mp.dash_hidden_ids is null then null else cf_keys_true(mp.dash_hidden_ids) end,
      'dashOrder', to_jsonb(mp.dash_order),
      'regFilter', mp.reg_filter,
      'regFilterCats', to_jsonb(mp.reg_filter_cats),
      'regFilterScheds', to_jsonb(mp.reg_filter_scheds),
      'regFilterStatus', to_jsonb(mp.reg_filter_status)))
    into out
    from member_preferences mp
    where mp.household_id = hid and mp.user_id = auth.uid();
  return coalesce(out, '{}'::jsonb);
end $$;

-- Seed each member's row from what the household shared until now, so nobody's
-- theme or column order resets on upgrade. `do nothing` on conflict: once a
-- member has a row it is theirs, and re-running this file must not overwrite
-- it with the household's stale copy. A function rather than a bare statement
-- so tests/member-prefs.sql can run it against a household it set up itself.
create or replace function cf_seed_member_preferences()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  insert into member_preferences (household_id, user_id, dark_mode, forecast_horizon,
      col_order, budget_col_order, dash_hidden_ids, dash_order,
      reg_filter, reg_filter_cats, reg_filter_scheds, reg_filter_status)
    select m.household_id, m.user_id, s.dark_mode, s.forecast_horizon,
      nullif(s.col_order, '{}'), nullif(s.budget_col_order, '{}'),
      nullif(s.dash_hidden_ids, '{}'), nullif(s.dash_order, '{}'),
      s.reg_filter, nullif(s.reg_filter_cats, '{}'),
      nullif(s.reg_filter_scheds, '{}'), nullif(s.reg_filter_status, '{}')
    from household_members m
    join household_settings s on s.household_id = m.household_id
    on conflict (household_id, user_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function cf_seed_member_preferences() from public, anon, authenticated;
revoke execute on function cf_member_pref_keys() from public, anon, authenticated;
select cf_seed_member_preferences();

-- AI usage, per member per day ------------------------------------------------
--
-- The ai-proxy Edge Function spends the deployment owner's Anthropic key on
-- behalf of signed-in household members. Membership bounds *who*; this bounds
-- *how much*: one row per user per UTC day, counted by the function before it
-- calls Anthropic. RLS is on with no policies, so nobody reads or resets the
-- counter directly — only ai_take_quota touches it.
create table if not exists ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  calls int not null default 0,
  primary key (user_id, day)
);
alter table ai_usage enable row level security;

-- Counts one call for the caller today and says whether it is within
-- p_limit. Counting happens either way, so a caller who keeps going past the
-- limit stays past it. The limit comes from the function's environment
-- (AI_DAILY_LIMIT); a user calling this directly with a bigger number only
-- spends their own count faster.
create or replace function ai_take_quota(p_limit int)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  if auth.uid() is null then
    return false;
  end if;
  insert into ai_usage as u (user_id, day, calls) values (auth.uid(), (now() at time zone 'utc')::date, 1)
    on conflict (user_id, day) do update set calls = u.calls + 1
    returning calls into n;
  return n <= greatest(coalesce(p_limit, 0), 0);
end $$;

-- Leaving, removing, deleting --------------------------------------------------
--
-- A member could be disabled but never removed, nobody could leave a
-- household, and there was no way to delete an account — while privacy.html
-- told people their data stays "until you delete your account". These are the
-- three ways out. The rules live here, not in the interface:
--   * the last member leaving takes the household (and all its data) with them
--   * a household is never left without an owner while it has other members —
--     make someone else an owner first (the owner-only update policy on
--     household_members allows role = 'owner')
--   * only an owner removes someone else, and nobody removes themselves that
--     way (that is leaving)
-- A departing member's own preferences and push subscriptions go with them.

-- The shared step: take `uid` out of `hid`. Not callable directly.
create or replace function cf_remove_membership(hid uuid, uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from household_members where household_id = hid and user_id = uid;
  delete from member_preferences where household_id = hid and user_id = uid;
  delete from push_subscriptions where household_id = hid and user_id = uid;
end $$;
revoke execute on function cf_remove_membership(uuid, uuid) from public, anon, authenticated;

-- The caller's household, disabled or not: a disabled member may still leave.
create or replace function cf_household_of(uid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select household_id from household_members where user_id = uid limit 1;
$$;
revoke execute on function cf_household_of(uuid) from public, anon, authenticated;

create or replace function leave_household()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  hid uuid := cf_household_of(auth.uid());
  me household_members%rowtype;
  others int;
  other_owners int;
begin
  if hid is null then
    raise exception 'You are not in a household.';
  end if;
  select * into me from household_members where household_id = hid and user_id = auth.uid();
  select count(*) into others from household_members where household_id = hid and user_id <> auth.uid();
  if others = 0 then
    -- The last one out: nobody is left to have the data, so it goes.
    delete from households where id = hid;
    return 'deleted';
  end if;
  select count(*) into other_owners from household_members
    where household_id = hid and user_id <> auth.uid() and role = 'owner' and not disabled;
  if me.role = 'owner' and other_owners = 0 then
    raise exception 'You are the only owner. Make another member an owner before you leave.'
      using errcode = '42501';
  end if;
  perform cf_remove_membership(hid, auth.uid());
  return 'left';
end $$;

create or replace function remove_member(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare hid uuid := cf_my_household();
begin
  if not is_household_owner(hid) then
    raise exception 'Only a household owner can remove a member.' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'To remove yourself, leave the household instead.';
  end if;
  if not exists (select 1 from household_members where household_id = hid and user_id = p_user_id) then
    raise exception 'That person is not a member of this household.';
  end if;
  perform cf_remove_membership(hid, p_user_id);
end $$;

-- Leaves the household under the rules above, then deletes the account. The
-- references to the user that do not cascade (invites they made or used, the
-- last-updated-by stamps) are cleared first; the rest (memberships, push
-- subscriptions, preferences, AI usage) cascade from auth.users.
create or replace function delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in.';
  end if;
  if cf_household_of(uid) is not null then
    perform leave_household();
  end if;
  delete from household_invites where created_by = uid;
  update household_invites set used_by = null where used_by = uid;
  update household_settings set updated_by = null where updated_by = uid;
  update household_data set updated_by = null where updated_by = uid;
  -- household_field_versions.updated_by is on delete set null.
  delete from auth.users where id = uid;
end $$;

-- ═══════════════════════════════════════════════════════════════════════════
-- Nightly server backups (review §5: "no server-side backup of its own").
--
-- A backup file only exists if someone remembers to download one, and a bad
-- save (a buggy client, a restore of the wrong file, a member deleting a year)
-- is synced to every device within seconds. So the server keeps its own: a
-- copy of each household as the app loads it, taken nightly by pg_cron when
-- the household has changed since the last one, thirty kept per household.
-- Receipt images are not copied (the manifest is): they live in `receipts`,
-- unchanged by a bad save, and copying them nightly would multiply storage.
--
-- Any member can list and download them, a view-only member included —
-- reading is all it is; restoring goes through the app's ordinary restore,
-- which only a member who can edit can save.
-- ═══════════════════════════════════════════════════════════════════════════
create table if not exists household_backups (
  id bigint generated always as identity primary key,
  household_id uuid not null references households(id) on delete cascade,
  taken_at timestamptz not null default now(),
  -- household_settings.updated_at when it was taken: what "changed since the
  -- last one" compares, and what the list shows as the household's state.
  saved_at timestamptz,
  kind text not null default 'nightly' check (kind in ('nightly', 'manual')),
  payload jsonb not null,
  bytes int not null,
  entry_count int not null default 0
);
create index if not exists household_backups_by_household on household_backups (household_id, taken_at desc);
-- Read through the functions below only; no client role touches the table.
alter table household_backups enable row level security;

create or replace function cf_backup_keep() returns int language sql immutable as $$ select 30 $$;

-- Takes one household's backup and trims it to the newest cf_backup_keep().
create or replace function cf_snapshot_household(hid uuid, p_kind text default 'nightly')
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  data jsonb := cf_household_payload(hid, false)->'data';
  new_id bigint;
begin
  if data is null or data = '{}'::jsonb then
    return null;
  end if;
  insert into household_backups (household_id, saved_at, kind, payload, bytes, entry_count)
  values (hid, cf_ts(data->>'savedAt'), p_kind, data, octet_length(data::text),
          coalesce(jsonb_array_length(case when jsonb_typeof(data->'entries') = 'array' then data->'entries' end), 0))
  returning id into new_id;
  delete from household_backups b
  where b.household_id = hid
    and b.id not in (select id from household_backups where household_id = hid order by taken_at desc, id desc limit cf_backup_keep());
  return new_id;
end $$;

-- The nightly job: every household saved since its newest backup. Returns how
-- many it took. One household failing does not stop the rest.
create or replace function cf_snapshot_households()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  h record;
  taken int := 0;
begin
  for h in
    select s.household_id, s.updated_at
    from household_settings s
    where (select b.saved_at from household_backups b
           where b.household_id = s.household_id
           order by b.taken_at desc, b.id desc limit 1) is distinct from s.updated_at
       or not exists (select 1 from household_backups b where b.household_id = s.household_id)
  loop
    begin
      if cf_snapshot_household(h.household_id, 'nightly') is not null then
        taken := taken + 1;
      end if;
    exception when others then
      raise warning 'Nightly backup of household % failed: %', h.household_id, sqlerrm;
    end;
  end loop;
  return taken;
end $$;

-- The caller's household's backups, newest first, without their contents.
create or replace function list_server_backups()
returns table (id bigint, taken_at timestamptz, saved_at timestamptz, kind text, bytes int, entry_count int)
language sql
security definer
set search_path = public
stable
as $$
  select b.id, b.taken_at, b.saved_at, b.kind, b.bytes, b.entry_count
  from household_backups b
  where b.household_id = cf_my_household()
  order by b.taken_at desc, b.id desc;
$$;

-- One backup's contents: the household as the app loads it, ready for the
-- app's restore. Null for a backup that is not the caller's household's.
create or replace function get_server_backup(p_id bigint)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select b.payload || jsonb_build_object('exportedAt', b.taken_at, 'serverBackupId', b.id)
  from household_backups b
  where b.id = p_id and b.household_id = cf_my_household();
$$;

-- "Back up now", before something risky. A member who can edit only, and not
-- more than once a minute, so a stuck button cannot push the nightly copies
-- out of the thirty kept.
create or replace function take_server_backup()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare hid uuid := cf_my_household();
begin
  if hid is null or not is_household_writer(hid) then
    raise exception 'Only a member who can edit can take a backup.' using errcode = '42501';
  end if;
  if exists (select 1 from household_backups where household_id = hid and kind = 'manual' and taken_at > now() - interval '1 minute') then
    raise exception 'A backup was taken less than a minute ago.' using errcode = '55P03';
  end if;
  return cf_snapshot_household(hid, 'manual');
end $$;

revoke execute on function cf_household_payload(uuid, boolean) from public, anon, authenticated;
revoke execute on function cf_snapshot_household(uuid, text) from public, anon, authenticated;
revoke execute on function cf_snapshot_households() from public, anon, authenticated;
revoke execute on function list_server_backups() from public, anon;
revoke execute on function get_server_backup(bigint) from public, anon;
revoke execute on function take_server_backup() from public, anon;
grant execute on function list_server_backups() to authenticated;
grant execute on function get_server_backup(bigint) to authenticated;
grant execute on function take_server_backup() to authenticated;

-- The schedule: 09:17 UTC, the small hours across North America. pg_cron is
-- an extension Supabase offers but does not switch on; where it cannot be
-- created (a plain Postgres, as in CI) this says so and carries on — the
-- backups are then taken only by "Back up now", until it is. Safe to re-run:
-- the job is replaced, not duplicated.
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'Nightly backups: pg_cron is not available here (%). Enable it under Database → Extensions, then run this file again.', sqlerrm;
    return;
  end;
  begin
    perform cron.unschedule('cashflow-nightly-backup');
  exception when others then
    null; -- not scheduled yet
  end;
  perform cron.schedule('cashflow-nightly-backup', '17 9 * * *', 'select public.cf_snapshot_households()');
end $$;
