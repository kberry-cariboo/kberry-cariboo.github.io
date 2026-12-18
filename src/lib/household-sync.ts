import { safeStorage, useCallback, useEffect, useMemo, useRef, useState } from "./runtime.js";
import { supabaseClient } from "./supabase-config.js";
import { DEFAULT_ACCOUNT_ID, DEFAULT_ACCOUNT_NAME, SCHEMA_VERSION, migrateHouseholdPayload } from "./migrate.js";
import { DEFAULT_HOLIDAY_REGION } from "./holidays.js";
import { localDateStr } from "./dates.js";
import { DEFAULT_CURRENCY, DEFAULT_LOCALE, downloadBlob } from "./format.js";
import { receiptSig, receiptStoreAll, receiptStoreClear, receiptStoreDelete, receiptStorePut } from "./receipt-store.js";
import { describeClashes, mergeFields, sameRow, type ClashRule } from "./sync-merge.js";
import { syncBaseClear, syncBaseGet, syncBasePut, type SyncBase } from "./sync-base.js";
import { DEFAULT_ALERT_THRESHOLD, DEFAULT_BUDGET_COLS, DEFAULT_CATEGORIES, DEFAULT_CATEGORY_COLORS, DEFAULT_ENTRIES_COLS, MONTHS, useLS } from "./app-data.js";
import { toast } from "../components/auth-misc.js";
import type { DebtFigures, HouseholdData, HouseholdPayload, MemberPrefs, OverridesByYear, Setters } from "../types.js";
  // ── Centralized Supabase auth calls ────────────────────────────────
  // Every supabase.auth touchpoint lives in this file (these helpers plus
  // useHousehold below); components never call supabaseClient directly.
  export async function sbSignIn(email, password) {
    if (!supabaseClient) throw new Error("Supabase isn't configured yet.");
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }
  export async function sbSignUp(email, password) {
    if (!supabaseClient) throw new Error("Supabase isn't configured yet.");
    const { error } = await supabaseClient.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error;
  }
  export async function sbResetPassword(email) {
    if (!supabaseClient) throw new Error("Supabase isn't configured yet.");
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  }
  // Verify the current password by re-authenticating, then set the new one.
  export async function sbChangePassword(email, currentPassword, nextPassword) {
    try {
      await sbSignIn(email, currentPassword);
    } catch (e) {
      throw new Error("Current password is incorrect.");
    }
    const { error } = await supabaseClient.auth.updateUser({ password: nextPassword });
    if (error) throw error;
  }
  // ── The one list of household data ─────────────────────────────────────────
  //
  // Every mechanism that has to know about a piece of household data derives
  // from this table: the localStorage key and default it loads with, the guard
  // that vets a value arriving from the cloud or a backup file, whether editing
  // it schedules a save, whether it belongs in a JSON export, and which keys to
  // clear when a second household signs in on the same device.
  //
  // It exists because adding one field used to mean editing ten hand-maintained
  // lists across three files plus the SQL, and missing any one of them failed
  // *silently*. Holidays shipped missing two of them: it wasn't in the autosave
  // dependency array, so editing a holiday on its own scheduled no save at all,
  // and it had no column in the payload function, so what did get sent was
  // dropped by the server without an error. Both looked completely wired.
  //
  // Adding a field is now one row here, and nothing else on the client:
  // useHouseholdState below creates its state from this table, so there is no
  // second list left to forget. App.js destructures the bindings it happens to
  // use, but that's local convenience — an undestructured field still syncs,
  // and a misspelt one is a ReferenceError rather than silence.
  //
  // The database declares the same set in cf_payload_keys() (supabase/schema.sql)
  // — it can't derive from this table, being SQL run by hand against Supabase —
  // so tests/payload-fields.mjs fails CI if the two ever disagree, and
  // cf_apply_household_payload refuses a payload key it has no column for
  // rather than dropping it. Adding a field here means adding it there too.
  //
  //   kind      how a value from the cloud or a backup file is vetted
  //     array     must be an array
  //     object    must be a non-null object
  //     value     must not be null/undefined (numbers, booleans)
  //     truthy    must be truthy (a year of 0 or an empty filter is not a value)
  //   apply     a custom guard, when one of the above won't do
  //   backup    goes into Settings → Export Backup, and is restored from one
  //
  // There is no "does editing this count as unsaved work" flag. There was one,
  // on seven of the twenty-eight fields, and the other twenty-one were the bug:
  // edit a category, a currency, the alert threshold, a holiday or a debt
  // figure while autosave is off (which is what a failed load leaves you with)
  // and nothing recorded that the device was holding work — so the next
  // successful load took the plain adoptLoaded path and replaced it, with no
  // prompt and no push. Every field in this table is a field the server is
  // supposed to have, so editing any of them is unsaved work.
  // Overrides without their receipt images: what goes to the server (receipts
  // travel separately, via put_receipt) and what goes into localStorage
  // (receipts live in IndexedDB — see receipt-store.js).
  export function stripOverrideAttachments(byYr: OverridesByYear): OverridesByYear {
    const out = {};
    Object.keys(byYr || {}).forEach((year) => {
      const yOvs = byYr[year] || {};
      out[year] = {};
      Object.keys(yOvs).forEach((k) => {
        const o = yOvs[k];
        if (o && o.attachment !== void 0) {
          const copy = Object.assign({}, o);
          delete copy.attachment;
          out[year][k] = copy;
        } else {
          out[year][k] = o;
        }
      });
    });
    return out;
  }
  // String figures to numbers; "" (not filled in) and anything unparseable
  // are left exactly as they were.
  export function normaliseDebtFigures(debts: Record<string, unknown>): Record<string, DebtFigures> {
    const out = {};
    Object.keys(debts).forEach((k) => {
      const d = debts[k];
      if (!d || typeof d !== "object") {
        out[k] = d;
        return;
      }
      const copy = Object.assign({}, d);
      ["balance", "rate", "payment"].forEach((f) => {
        if (typeof copy[f] === "string" && copy[f].trim() !== "" && Number.isFinite(Number(copy[f]))) copy[f] = Number(copy[f]);
      });
      out[k] = copy;
    });
    return out;
  }
  // A row of HOUSEHOLD_FIELDS or MEMBER_PREF_FIELDS.
  export interface FieldSpec<K extends string = string> {
    key: K;
    /** Its localStorage key on this device. */
    storage: string;
    initial: () => unknown;
    /** Which guard accepts a value arriving from the server (HOUSEHOLD_GUARDS). */
    kind?: "array" | "object" | "value" | "truthy";
    /** In household backups. */
    backup?: boolean;
    /** What is written to localStorage, when not the value itself. */
    toStorage?: (v: any) => unknown;
    /** A guard of its own, in place of `kind`'s. */
    apply?: (v: any, set: (v: any) => void) => void;
  }
  export const HOUSEHOLD_FIELDS = [
    { key: "entries", storage: "cf_entries", initial: () => [], kind: "array", backup: true },
    { key: "overridesByYr", storage: "cf_overrides", initial: () => ({}), kind: "object", backup: true, toStorage: stripOverrideAttachments },
    { key: "yearConfigs", storage: "cf_years", initial: () => [{ year: (new Date()).getFullYear(), openingBalance: 0 }], kind: "array", backup: true },
    { key: "categories", storage: "cf_categories", initial: () => DEFAULT_CATEGORIES, kind: "array", backup: true },
    { key: "categoryColors", storage: "cf_category_colors", initial: () => DEFAULT_CATEGORY_COLORS, kind: "object", backup: true },
    // The default must track the cf_years row above — a hardcoded year left
    // fresh installs pointed at an empty year once the calendar rolled over.
    { key: "activeYear", storage: "cf_activeYear", initial: () => (new Date()).getFullYear(), kind: "truthy", backup: true },
    { key: "alertThreshold", storage: "cf_alertThresh", initial: () => DEFAULT_ALERT_THRESHOLD, kind: "value", backup: true },
    // What the household owns, for the net worth figure. Debts are already
    // known (debtData) and the projection already knows what is in the
    // accounts; this is the third part, and the only one nothing could infer.
    { key: "assets", storage: "cf_assets", initial: () => [], kind: "array", backup: true },
    { key: "goals", storage: "cf_goals", initial: () => [], kind: "array", backup: true },
    // Registered-account room (RRSP, TFSA, FHSA) per person and year, and what
    // each category is for tax purposes — src/lib/tax.ts, Plan → Tax.
    { key: "taxRooms", storage: "cf_tax_rooms", initial: () => [], kind: "array", backup: true },
    { key: "categoryTaxTags", storage: "cf_category_tax_tags", initial: () => ({}), kind: "object", backup: true },
    // Shared costs and settlements between people — src/lib/split.ts, Plan → Shared.
    { key: "sharedItems", storage: "cf_shared_items", initial: () => [], kind: "array", backup: true },
    // The two inputs to the payoff simulation. Not reading preferences: they
    // change the debt-free date, the total interest and the payoff order the
    // Payoff screen reports, so with them on the device two people looking at
    // the same household got different answers to "when are we out of debt".
    // The debts themselves have always been household data; what you are
    // planning to do about them is the same kind of thing.
    //
    // Which of avalanche and snowball is *highlighted* stays device-local, and
    // that is the line: the comparison is the household's, the pane you happen
    // to be reading is yours.
    { key: "debtExtra", storage: "cf_debt_extra", initial: () => "100", kind: "truthy", backup: true },
    { key: "debtSimExcluded", storage: "cf_debt_sim_excluded", initial: () => [], kind: "array", backup: true },
    { key: "budgetTargets", storage: "cf_budgtargets", initial: () => ({}), kind: "object", backup: true },
    { key: "templates", storage: "cf_templates", initial: () => [], kind: "array", backup: true },
    { key: "completed", storage: "cf_completed", initial: () => ({}), kind: "object", backup: true },
    // Figures arrive as numbers from the cloud; a backup or an older device may
    // still carry the strings of cents the tracker used to write. Normalised
    // here so a debt's balance is one type however it got onto this device.
    { key: "debtData", storage: "cf_debt_data", initial: () => ({}), backup: true, apply: (v, set) => {
      if (v && typeof v === "object") set(normaliseDebtFigures(v));
    } },
    // Tombstones for the year-copy sync: source-entry id -> true, recorded
    // whenever the user deletes a one-time entry that was itself a copy
    // (entry.copiedFrom set). Without this, re-running "Copy year -> year+1"
    // has no way to tell "never copied" apart from "copied, then the user
    // deliberately deleted it" — both just look like the target entry is
    // missing — and would resurrect the deleted copy on the next sync.
    { key: "deletedCopyIds", storage: "cf_deleted_copy_ids", initial: () => ({}), kind: "object", backup: true },
    // { [year]: { "YYYY-MM-DD": { name, optional, source } } } — the
    // household's own statutory-holiday list, managed in Settings. Empty until
    // someone edits a year or fetches one; every year without an entry falls
    // back to the rules in holidays.js. Household data like anything else:
    // corrected on one device, right on every device.
    { key: "holidays", storage: "cf_holidays", initial: () => ({}), kind: "object", backup: true },
    // Household-wide, not per-device: everyone sharing a budget has to see the
    // same figures in the same currency, and the statutory holidays that
    // decide when a payday lands are already household data (the `holidays`
    // table above).
    { key: "currency", storage: "cf_currency", initial: () => DEFAULT_CURRENCY, kind: "truthy", backup: true },
    { key: "locale", storage: "cf_locale", initial: () => DEFAULT_LOCALE, kind: "truthy", backup: true },
    { key: "holidayRegion", storage: "cf_holiday_region", initial: () => DEFAULT_HOLIDAY_REGION, kind: "truthy", backup: true },
    // What changed, who changed it, and when — reverse-chronological, newest
    // first, capped at ACTIVITY_LIMIT. Household data, so a shared budget stops
    // appearing to edit itself: the Audit page could only ever show occurrence
    // overrides, which is one kind of change out of seven.
    //
    // A plain array under last-write-wins, like everything else in the payload.
    // Two devices writing concurrently is already the conflict the savedAt
    // check catches, so this needs no merge rule of its own — and a log is the
    // one field where losing the loser's entries is the same outcome as losing
    // the loser's edits, which is what the user is being told about anyway.
    { key: "activity", storage: "cf_activity", initial: () => [], kind: "array", backup: true },
    // Where the household's money lives. Never empty: a payload without one is
    // given the single default account by migrateHouseholdPayload, so every
    // reader can assume at least one exists.
    // A custom apply, not the plain array guard: that one accepts `[]`, and a
    // household with zero accounts is the single state the rest of the app
    // cannot render — every entry would point at an account that isn't there.
    // An absent or empty list means "whatever this device already has", which
    // for a household that predates accounts is the one default below.
    { key: "accounts", storage: "cf_accounts", initial: () => [{ id: DEFAULT_ACCOUNT_ID, name: DEFAULT_ACCOUNT_NAME, kind: "chequing" }], backup: true, apply: (v, set) => {
      if (Array.isArray(v) && v.length > 0) set(v);
    } }
  ] satisfies FieldSpec<keyof HouseholdData>[];
  // The table and the HouseholdData type describe the same fields: a key in
  // one and not the other is a compile error here, not a field that silently
  // never syncs.
  type UndeclaredHouseholdField = Exclude<keyof HouseholdData, (typeof HOUSEHOLD_FIELDS)[number]["key"]>;
  export const HOUSEHOLD_FIELDS_COMPLETE: [UndeclaredHouseholdField] extends [never] ? true : UndeclaredHouseholdField = true;
  // One member's view of the household — not the household. These used to be
  // rows of the table above, so they synced to everyone: switching to dark
  // mode, reordering a grid or filtering Entries changed every other member's
  // screen on their next load. They were put there so a preference would follow
  // you to your phone, which is right; following your partner to theirs is not.
  //
  // Now each member has their own row (member_preferences, via
  // load_my_preferences / save_my_preferences), which follows them to every
  // device they sign in on and nowhere else. Same storage keys as before, so a
  // device keeps what it had across the upgrade; same `kind`/`apply` guards,
  // applied to what the server sends. Not in backups: a backup is the
  // household's, and these are one person's. The schema declares the same keys
  // in cf_member_pref_keys(), and tests/payload-fields.mjs holds the two
  // together.
  export const MEMBER_PREF_FIELDS = [
    { key: "darkMode", storage: "cf_darkMode", initial: () => {
      try {
        return window.matchMedia("(prefers-color-scheme: dark)").matches;
      } catch (e) {
        return false;
      }
    }, kind: "value" },
    { key: "forecastHorizon", storage: "cf_forecastHorizon", initial: () => 90, kind: "value" },
    { key: "dashHidden", storage: "cf_dash_hidden", initial: () => ({}), kind: "object" },
    { key: "dashOrder", storage: "cf_dash_order", initial: () => [], kind: "array" },
    // "actions" is a fixed trailing column, not a reorderable one: an older
    // payload that still lists it would otherwise reintroduce it.
    { key: "colOrder", storage: "cf_col_order", initial: () => DEFAULT_ENTRIES_COLS, apply: (v, set) => {
      if (Array.isArray(v) && v.length > 1) set(v.filter((c) => c !== "actions"));
    } },
    // The four Entries filters keep their old "cf_reg_filter"/"regFilter"
    // names on purpose: renaming a storage key or a payload field would
    // silently reset every existing user's saved filters, locally and in any
    // synced household, on upgrade. Only the in-code bindings in App.js were
    // renamed to the "entries" wording used everywhere else.
    // The Budget grid's column order, beside the Entries grid's `colOrder`
    // above. Both follow you to every device you sign in on — and, since they
    // moved here, no further: not to the other members of the household.
    { key: "budgetColOrder", storage: "cf_budget_col_order", initial: () => DEFAULT_BUDGET_COLS, apply: (v, set) => {
      if (Array.isArray(v) && v.length > 1) set(v);
    } },
    { key: "regFilter", storage: "cf_reg_filter", initial: () => "all", kind: "truthy" },
    { key: "regFilterCats", storage: "cf_reg_filter_cats", initial: () => [], kind: "array" },
    { key: "regFilterScheds", storage: "cf_reg_filter_scheds", initial: () => [], kind: "array" },
    { key: "regFilterStatus", storage: "cf_reg_filter_status", initial: () => [], kind: "array" },
  ] satisfies FieldSpec<keyof MemberPrefs>[];
  type UndeclaredMemberPref = Exclude<keyof MemberPrefs, (typeof MEMBER_PREF_FIELDS)[number]["key"]>;
  export const MEMBER_PREF_FIELDS_COMPLETE: [UndeclaredMemberPref] extends [never] ? true : UndeclaredMemberPref = true;
  // How long the activity log gets (declared beside the merge that keeps it).
  export { ACTIVITY_LIMIT } from "./sync-merge.js";
  // Creates the localStorage-backed state for every field in the table, in
  // table order, and returns the two objects useHouseholdData indexes by field
  // key. Calling useLS in a loop is safe here precisely because
  // HOUSEHOLD_FIELDS is a module-level constant: the number of hooks and their
  // order can't vary between renders.
  //
  // This is what lets the table be the only place a field is declared. App.js
  // used to repeat every field three more times — one useLS call, one entry in
  // a houseValues literal, one in a houseSetters literal — and omitting either
  // literal produced a field that looked wired but never left the device.
  export function useHouseholdState(): { values: HouseholdData; setters: Setters<HouseholdData> } {
    const values = {} as HouseholdData;
    const setters = [];
    for (const f of HOUSEHOLD_FIELDS) {
      const [value, set] = useLS(f.storage, f.initial, f.toStorage);
      (values as Record<keyof HouseholdData, unknown>)[f.key] = value;
      setters.push(set);
    }
    // `values` is rebuilt every render (plain reads, no computation) so
    // buildPayload can never close over a stale field. The setters object is
    // built once — useLS's setter identity never changes — which is what keeps
    // applyPayload and loadData stable, and the household-load effect firing
    // on `household` rather than on every render.
    const stableSetters = useMemo(
      () => HOUSEHOLD_FIELDS.reduce((o, f, i) => {
        o[f.key] = setters[i];
        return o;
      }, {} as Setters<HouseholdData>),
      []
    );
    return { values, setters: stableSetters };
  }
  // The named fields of a payload.
  export const pickFields = <T extends object>(src: T, keys: string[]): Partial<T> => keys.reduce((o, k) => {
    o[k] = src[k];
    return o;
  }, {} as Partial<T>);
  export const HOUSEHOLD_GUARDS: Record<NonNullable<FieldSpec["kind"]>, (v: any, set: (v: any) => void) => void> = {
    array: (v, set) => {
      if (Array.isArray(v)) set(v);
    },
    object: (v, set) => {
      if (v && typeof v === "object") set(v);
    },
    value: (v, set) => {
      if (v != null) set(v);
    },
    truthy: (v, set) => {
      if (v) set(v);
    }
  };
  export const houseApply = (f: FieldSpec) => f.apply || HOUSEHOLD_GUARDS[f.kind] || HOUSEHOLD_GUARDS.value;
  // What the payload carries, and what a second household's leftovers are
  // cleared from — both were separate hand-written lists.
  export const HOUSEHOLD_SYNCED_FIELDS = HOUSEHOLD_FIELDS.map((f) => ({ key: f.key, apply: houseApply(f) }));
  export const HOUSEHOLD_BACKUP_FIELDS = HOUSEHOLD_FIELDS.filter((f) => f.backup);
  // The one way a backup file is made. There used to be two: Settings built
  // it from the table above, and the 30-day reminder's "Export backup" listed
  // fourteen fields by hand — and missed nine, accounts among them, so a
  // restore from that file left every entry pointing at an account that no
  // longer existed. Both buttons call this now.
  export function buildHouseholdBackup(values) {
    return HOUSEHOLD_BACKUP_FIELDS.reduce((acc, f) => {
      acc[f.key] = values[f.key];
      return acc;
    }, { schemaVersion: SCHEMA_VERSION, exportedAt: (new Date()).toISOString() });
  }
  // Downloads it, and records the date only when the download started — the
  // reminder coming back is a far smaller problem than a backup that wasn't.
  export function exportHouseholdBackup(values) {
    const blob = new Blob([JSON.stringify(buildHouseholdBackup(values), null, 2)], { type: "application/json" });
    if (!downloadBlob(`CashFlow_Backup_${localDateStr(new Date())}.json`, blob)) return false;
    safeStorage.set("cf_last_backup", String(Date.now()));
    return true;
  }
  // Every synced field's localStorage key, plus the per-year AI report cache.
  // On a shared device, a field's apply() only overwrites local state when the
  // newly-loaded household actually has a value for it — so without clearing
  // these first, a second household signing in on the same device would
  // inherit any field the first household's save happened not to set, i.e. the
  // previous household's leftover financial data. Device-level prefs that
  // aren't household-scoped (lock timeout, saved email, biometric credential,
  // swipe-coach dismissal) are deliberately left alone, as is cf_ai_key: a
  // personal credential isn't the household's to clear.
  export const HOUSEHOLD_LOCAL_STORAGE_KEYS = HOUSEHOLD_FIELDS.map((f) => f.storage);
  export function clearHouseholdLocalState() {
    try {
      HOUSEHOLD_LOCAL_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
      // The member's own preferences too: they are that person's, kept on the
      // server, and come back when they sign in again. Left behind, the next
      // person to sign in on this device would start from them.
      MEMBER_PREF_FIELDS.forEach((f) => localStorage.removeItem(f.storage));
      // Receipt photos are the household's too, and the most personal thing
      // it stores; a shared device must not keep them for the next person.
      receiptStoreClear();
      // And this device's copy of the household as last synced (the merge base).
      syncBaseClear();
      localStorage.removeItem(PREFS_UNSAVED_KEY);
      Object.keys(localStorage).filter((k) => k.startsWith("cf_ai_report_")).forEach((k) => localStorage.removeItem(k));
    } catch (e) {
      // Storage can throw outright in private/partitioned modes. Nothing
      // here is essential to the current interaction, so a failure is
      // genuinely ignorable — real save failures surface via
      // notifyStorageWriteFailure.
    }
  }
  export function useHousehold() {
    const [session, setSession] = useState(null);
    const [authLoading, setAuthLoading] = useState(true);
    const [household, setHousehold] = useState(null);
    const [members, setMembers] = useState([]);
    const [membershipLoading, setMembershipLoading] = useState(true);
    const refreshMembership = useCallback(async (uid) => {
      if (!supabaseClient) return;
      setMembershipLoading(true);
      try {
        const { data: myRow } = await supabaseClient.from("household_members").select("household_id").eq("user_id", uid).limit(1).maybeSingle();
        if (!myRow) {
          setHousehold(null);
          setMembers([]);
          return;
        }
        const [{ data: hh }, { data: mem }] = await Promise.all([
          supabaseClient.from("households").select("id, name").eq("id", myRow.household_id).maybeSingle(),
          supabaseClient.from("household_members").select("user_id, full_name, disabled, role, joined_at").eq("household_id", myRow.household_id).order("joined_at")
        ]);
        setHousehold(hh || { id: myRow.household_id, name: "My Household" });
        setMembers(mem || []);
      } finally {
        setMembershipLoading(false);
      }
    }, []);
    useEffect(() => {
      if (!supabaseClient) {
        setAuthLoading(false);
        setMembershipLoading(false);
        return;
      }
      supabaseClient.auth.getSession().then(({ data }) => {
        setSession(data.session || null);
        setAuthLoading(false);
        if (data.session) refreshMembership(data.session.user.id);
        else setMembershipLoading(false);
      });
      const { data: sub } = supabaseClient.auth.onAuthStateChange((_event, sess) => {
        setSession(sess);
        if (sess) {
          refreshMembership(sess.user.id);
        } else {
          setHousehold(null);
          setMembers([]);
          setMembershipLoading(false);
        }
      });
      return () => {
        sub?.subscription?.unsubscribe();
      };
    }, [refreshMembership]);
    const createHousehold = useCallback(async (fullName) => {
      if (!supabaseClient) throw new Error("Supabase isn't configured yet.");
      const { error } = await supabaseClient.rpc("create_household", { p_full_name: fullName || "" });
      if (error) throw error;
      if (session) await refreshMembership(session.user.id);
    }, [session, refreshMembership]);
    const joinHousehold = useCallback(async (code, fullName) => {
      if (!supabaseClient) throw new Error("Supabase isn't configured yet.");
      const { error } = await supabaseClient.rpc("join_household", { p_code: code, p_full_name: fullName || "" });
      if (error) throw error;
      if (session) await refreshMembership(session.user.id);
    }, [session, refreshMembership]);
    const createInvite = useCallback(async () => {
      if (!supabaseClient) throw new Error("Supabase isn't configured yet.");
      const { data, error } = await supabaseClient.rpc("create_invite");
      if (error) throw error;
      return data;
    }, []);
    const setMemberDisabled = useCallback(async (userId, disabled) => {
      if (!supabaseClient || !household || !session) return;
      const { error } = await supabaseClient.from("household_members").update({ disabled }).eq("household_id", household.id).eq("user_id", userId);
      if (error) throw error;
      await refreshMembership(session.user.id);
    }, [household, session, refreshMembership]);
    // View-only is a role, not a second flag, so a member has one status rather
    // than two that can contradict each other. The same owner-only policy that
    // governs disabling governs this.
    const setMemberRole = useCallback(async (userId, role) => {
      if (!supabaseClient || !household || !session) return;
      const { error } = await supabaseClient.from("household_members").update({ role }).eq("household_id", household.id).eq("user_id", userId);
      if (error) throw error;
      await refreshMembership(session.user.id);
    }, [household, session, refreshMembership]);
    const updateMyName = useCallback(async (fullName) => {
      if (!supabaseClient || !household || !session) return;
      const { error } = await supabaseClient.from("household_members").update({ full_name: fullName }).eq("household_id", household.id).eq("user_id", session.user.id);
      if (error) throw error;
      await refreshMembership(session.user.id);
    }, [household, session, refreshMembership]);
    // Rename any member row. RLS allows your own row always and other rows
    // only for the owner — a silently-filtered update returns zero rows, which
    // we surface as a permission error instead of a fake success.
    const updateMemberName = useCallback(async (userId, fullName) => {
      if (!supabaseClient || !household || !session) return;
      const { data, error } = await supabaseClient.from("household_members").update({ full_name: fullName }).eq("household_id", household.id).eq("user_id", userId).select("user_id");
      if (error) throw error;
      if (!data || !data.length) throw new Error("Only the household owner can rename other members.");
      await refreshMembership(session.user.id);
    }, [household, session, refreshMembership]);
    // Leaving, removing and deleting. The rules (last one out takes the
    // household; never leave it ownerless) are enforced by the RPCs — these
    // only call them and bring local state into line with the answer.
    const leaveHousehold = useCallback(async () => {
      if (!supabaseClient || !session) return;
      const { error } = await supabaseClient.rpc("leave_household");
      if (error) throw error;
      // The data on this device is the household's, and this person is no
      // longer in it.
      clearHouseholdLocalState();
      await refreshMembership(session.user.id);
    }, [session, refreshMembership]);
    const removeMember = useCallback(async (userId) => {
      if (!supabaseClient || !session) return;
      const { error } = await supabaseClient.rpc("remove_member", { p_user_id: userId });
      if (error) throw error;
      await refreshMembership(session.user.id);
    }, [session, refreshMembership]);
    const deleteMyAccount = useCallback(async () => {
      if (!supabaseClient || !session) return;
      const { error } = await supabaseClient.rpc("delete_my_account");
      if (error) throw error;
      clearHouseholdLocalState();
      try {
        await supabaseClient.auth.signOut();
      } catch (e) {
        // The account is gone; a sign-out that cannot reach the server still
        // clears the local session below.
      }
      setSession(null);
      setHousehold(null);
      setMembers([]);
    }, [session]);
    const signOut = useCallback(async () => {
      if (!supabaseClient) return;
      await supabaseClient.auth.signOut();
      clearHouseholdLocalState();
    }, []);
    return {
      configured: !!supabaseClient,
      session,
      authLoading,
      household,
      members,
      membershipLoading,
      createHousehold,
      joinHousehold,
      createInvite,
      setMemberDisabled,
      setMemberRole,
      updateMemberName,
      updateMyName,
      leaveHousehold,
      removeMember,
      deleteMyAccount,
      signOut
    };
  }
  // Every field synced between App state and the household's Supabase row.
  // Both directions — load (apply server data to state) and save (build the
  // payload to send) — read from this single list instead of two
  // hand-written ones that could silently drift apart (a field added to one
  // and forgotten in the other was exactly the class of bug this closes).
  // Adding a new synced setting: one useLS() in App.js, one property each in
  // the `values`/`setters` objects at the useHouseholdData call site, one
  // name in the debounce effect's dependency list there, and one entry here.
  // Each `apply` is a direct, unchanged transcription of the validation that
  // previously lived inline in applyPayload — legacy/malformed data (an old
  // backup, an older app version's payload) is still guarded exactly as
  // before, just declared once instead of duplicated across apply/build.
  // Deliberately NOT in this list: aiApiKey. It's a personal credential with
  // the holder's own billing behind it, and household_settings is readable by
  // every member — syncing it handed your API key to everyone you share a
  // budget with. It now lives only in this device's localStorage; enter it
  // per device. cf_ai_key is likewise absent from HOUSEHOLD_LOCAL_STORAGE_KEYS
  // above for the same reason: it isn't the household's to clear.
  // Edits that never reached the server. The service worker means the app
  // loads and is fully usable offline, so this is a real state to be in — and
  // previously a silent data-loss one: a failed load left autosave disabled,
  // the edits lived only in localStorage, and the next successful load
  // overwrote them from the server without a word.
  //
  // Two markers, both persisted so they survive the tab being closed:
  //   cf_unsaved_since  — set when a save fails or an edit happens while
  //                       autosave is disabled; cleared on a successful save.
  //   cf_last_synced_at — the payload savedAt this device last agreed with.
  //                       Comparing it to the server's tells us whether the
  //                       cloud moved on while we were away, which is the
  //                       difference between "safe to push" and "ask the user".
  export const UNSAVED_KEY = "cf_unsaved_since";
  export const SYNCED_AT_KEY = "cf_last_synced_at";
  export const readMarker = (k) => safeStorage.get(k);
  export const writeMarker = (k, v) => v == null ? safeStorage.remove(k) : safeStorage.set(k, v);

  // Puts receipt images into the overrides they belong to, for any override
  // that exists and has no image of its own. Never replaces one: an image
  // already in state is this device's, and at least as new as anything
  // arriving from storage or the server. Returns `byYr` itself when nothing
  // changed, so a no-op costs no render.
  // { 'override:<year>:<occId>': dataUrl } for every override carrying an image.
  export function collectAttachmentsOf(byYr) {
    const map = {};
    Object.keys(byYr || {}).forEach((year) => {
      const yOvs = byYr[year] || {};
      Object.keys(yOvs).forEach((k) => {
        if (yOvs[k] && yOvs[k].attachment) map["override:" + year + ":" + k] = yOvs[k].attachment;
      });
    });
    return map;
  }
  export function attachReceiptImages(byYr, images) {
    let out = byYr;
    Object.keys(images || {}).forEach((key) => {
      const m = /^override:(\d+):(.+)$/.exec(key);
      const img = images[key] && (typeof images[key] === "string" ? images[key] : images[key].dataUrl);
      if (!m || !img) return;
      const yOvs = (out || {})[m[1]];
      const ov = yOvs && yOvs[m[2]];
      if (!ov || ov.attachment) return;
      if (out === byYr) out = Object.assign({}, byYr);
      if (out[m[1]] === byYr[m[1]]) out[m[1]] = Object.assign({}, yOvs);
      out[m[1]][m[2]] = Object.assign({}, ov, { attachment: img });
    });
    return out;
  }
  export function useHouseholdData({ household, values, setters }) {
    const [status, setStatus] = useState("idle");
    const [msg, setMsg] = useState("");
    // True when this device is holding edits the server hasn't got.
    const [unsaved, setUnsaved] = useState(() => !!readMarker(UNSAVED_KEY));
    // Set when *both* sides changed independently — there's no safe automatic
    // answer, so the user picks. Holds the server copy while they decide.
    const [divergence, setDivergence] = useState(null);
    const initialized = useRef(false);
    const loadAttempted = useRef(false);
    const markUnsaved = useCallback(() => {
      if (!readMarker(UNSAVED_KEY)) writeMarker(UNSAVED_KEY, (new Date()).toISOString());
      setUnsaved(true);
    }, []);
    const clearUnsaved = useCallback(() => {
      writeMarker(UNSAVED_KEY, null);
      setUnsaved(false);
    }, []);
    const saveTimer = useRef(null);
    // True while a save is actually in flight (see saveData's queue below).
    const savingNow = useRef(false);
    const lastLoadedHousehold = useRef(null);
    // ownerKey ('override:<year>:<occId>') -> data URL, mirroring what the
    // receipts table holds server-side. Used to diff on save so only
    // added/changed/removed images travel over the network. Receipts are
    // strictly per-occurrence; entry-level attachments no longer exist.
    const receiptCache = useRef({});
    // Receipts in the server's manifest that this device has not fetched yet.
    // Absent from state because they have not arrived, not because anyone
    // removed them — so a save must never delete them for being absent.
    const pendingReceipts = useRef(new Set<string>());
    // This device's IndexedDB copy, { ownerKey: { dataUrl, sig } }, read once
    // on mount. A load waits for the read, so a manifest entry already held
    // here with the same fingerprint is not fetched again.
    const idbReceipts = useRef({});
    const idbRead = useRef(null);
    const idbLoaded = useRef(false);
    // The synced fingerprint when a load last failed. Edits made afterwards are
    // unsaved work; putting receipt images back into state is not an edit.
    const failedLoadSig = useRef(null);
    // The `savedAt` this device last loaded from the server — sent back on
    // every save so the server can detect a concurrent save from another
    // device/member and reject instead of silently overwriting it (AR2).
    const lastSavedAtRef = useRef(null);
    // The household as this device last agreed with the server on, with the
    // server's version of each field (see save_household_fields and
    // sync-merge.ts). Null until a load against a database that versions its
    // fields; without it saves go the old whole-household way.
    const baseRef = useRef<SyncBase | null>(null);
    const baseRead = useRef<Promise<unknown> | null>(null);
    // False once the database has turned out not to have save_household_fields
    // (schema.sql not re-run yet): every save then uses save_household.
    const fieldsRpc = useRef(true);
    const setBase = (b: SyncBase | null) => {
      baseRef.current = b;
      if (b) syncBasePut(b);
    };
    const applyPayload = useCallback((d) => {
      if (!d) return {};
      // A payload saved by an older, un-migrated client (another device that
      // hasn't reloaded yet) can predate any of the storage migrations. Pass
      // its own version through — migrateHouseholdPayload gates each step on
      // it, so a current payload costs one object spread and nothing else.
      // Never re-add an outer `< SCHEMA_VERSION` gate here: that is what used
      // to send an already-migrated payload back through the conversions.
      const data = migrateHouseholdPayload(d, d.schemaVersion || 0);
      // Report what actually reached state, field by field. The guards reject
      // values they don't like and a payload need not carry every field, so
      // "what the payload said" and "what the app now holds" are different
      // things — and it is the latter the sync baseline has to be built from.
      const applied = {};
      HOUSEHOLD_SYNCED_FIELDS.forEach(({ key, apply }) => apply(data[key], (v) => {
        applied[key] = v;
        setters[key](v);
      }));
      return applied;
    }, [setters]);
    // Receipt images live in the receipts table as binary blobs, not inside the
    // save payload — the payload only carries the rest of each entry/override.
    const stripAttachments = (list) => (list || []).map((e) => {
      if (!e || e.attachment === void 0) return e;
      const copy = Object.assign({}, e);
      delete copy.attachment;
      return copy;
    });
    const collectAttachments = useCallback(() => collectAttachmentsOf(values.overridesByYr), [values.overridesByYr]);
    // On mount: read what this device holds and put it back into the
    // overrides, which come out of localStorage without their images.
    useEffect(() => {
      idbRead.current = receiptStoreAll().then(async (all) => {
        idbReceipts.current = all;
        // Upgrading from the build that kept images in localStorage: the
        // stored overrides still carry them, and nothing rewrites that copy
        // until an override changes. Move them into IndexedDB first, then
        // rewrite localStorage without them — in that order, so a tab closed
        // in between loses nothing.
        let legacy = false;
        try {
          legacy = /"attachment":"data:/.test(localStorage.getItem("cf_overrides") || "");
        } catch (e) {
          // Storage unreadable: nothing to migrate from it.
        }
        if (legacy) {
          const inState = collectAttachmentsOf(valuesRef.current.overridesByYr);
          await Promise.all(Object.keys(inState).filter((k) => !all[k]).map(async (k) => {
            const rec = { dataUrl: inState[k], sig: await receiptSig(inState[k]) };
            all[k] = rec;
            await receiptStorePut(k, rec);
          }));
          setters.overridesByYr((prev) => Object.assign({}, prev));
        }
        if (Object.keys(all).length) setters.overridesByYr((prev) => attachReceiptImages(prev, all));
        idbLoaded.current = true;
      });
    }, []);
    // The merge base this device kept for the household, read before the
    // first load so offline edits carried across a reload can be merged.
    useEffect(() => {
      baseRef.current = null;
      if (!household) return;
      const hid = household.id;
      baseRead.current = syncBaseGet(hid).then((b) => {
        if (b && b.householdId === hid && !baseRef.current) baseRef.current = b;
      });
    }, [household && household.id]);
    // Keep IndexedDB in step with the images in state: store new or changed
    // ones, drop ones no override carries any more. Only once the mount read is
    // done — before it, state has none of them, and every one would look
    // removed.
    useEffect(() => {
      if (!idbLoaded.current) return;
      const current = collectAttachments();
      const known = idbReceipts.current;
      Object.keys(current).forEach((key) => {
        if (known[key] && known[key].dataUrl === current[key]) return;
        const rec = { dataUrl: current[key], sig: null };
        known[key] = rec;
        receiptSig(rec.dataUrl).then((sig) => {
          rec.sig = sig;
          receiptStorePut(key, rec);
        });
      });
      Object.keys(known).forEach((key) => {
        if (current[key] || pendingReceipts.current.has(key)) return;
        delete known[key];
        receiptStoreDelete(key);
      });
    }, [collectAttachments]);
    // Whether the images in state differ from what the server is known to
    // hold. The payload fingerprint below strips images (they travel through
    // put_receipt, not the payload), so on its own it cannot see a change to a
    // receipt. Today that never matters — every occurrence save also stamps
    // _savedAt and its edit history, which the fingerprint does see — but it
    // is the receipt that has to reach the server, and this says so directly
    // rather than leaning on a side effect.
    const receiptsDirty = () => {
      const current = collectAttachments();
      const cached = receiptCache.current;
      return Object.keys(current).some((k) => cached[k] !== current[k])
        || Object.keys(cached).some((k) => !current[k] && !pendingReceipts.current.has(k));
    };
    // The synced shape of a set of field values. Shared by the payload that
    // gets sent and by the baseline the autosave compares against, so the two
    // can never be normalised differently and disagree about what "unchanged"
    // means.
    const normaliseFields = (src: HouseholdData): HouseholdPayload => {
      const out = {} as HouseholdPayload;
      HOUSEHOLD_SYNCED_FIELDS.forEach(({ key }) => {
        (out as Record<keyof HouseholdData, unknown>)[key] = src[key];
      });
      out.entries = stripAttachments(out.entries);
      out.overridesByYr = stripOverrideAttachments(out.overridesByYr);
      out.schemaVersion = SCHEMA_VERSION;
      return out;
    };
    const buildPayload = useCallback(() => {
      const out = normaliseFields(values);
      out.savedAt = (new Date()).toISOString();
      return out;
    }, [values]);
    // A fingerprint of everything that gets synced, with savedAt removed — it
    // is a fresh timestamp on every build, so leaving it in would make every
    // payload look different from every other one.
    const sigOf = (p) => {
      const c = Object.assign({}, p);
      delete c.savedAt;
      return JSON.stringify(c);
    };
    // What the cloud is known to already hold. Set when a save succeeds, and
    // when a load applies the server's copy.
    const syncedSig = useRef(null);
    // `values` is rebuilt every render; the load callbacks are deliberately
    // stable (see stableSetters above), so they read the current set through
    // this rather than closing over one.
    const valuesRef = useRef(values);
    valuesRef.current = values;
    // The baseline the autosave compares against: the fields the load just
    // applied, over the ones it left alone.
    const adoptLoaded = (applied, versions: Record<string, string> | null = null) => {
      const snap = normaliseFields(Object.assign({}, valuesRef.current, applied));
      syncedSig.current = sigOf(snap);
      if (versions && household) setBase({ householdId: household.id, data: snap, versions });
    };
    // Fetches, one at a time, the receipts the manifest listed and this device
    // lacked, and puts each into its override as it arrives. An error (offline)
    // leaves the key pending for the next load; a null answer means the receipt
    // was deleted since, and it stops being pending.
    const fetchPendingReceipts = useCallback(async () => {
      if (!supabaseClient) return;
      const batch = pendingReceipts.current;
      for (const key of Array.from(batch)) {
        let got: { b64?: string; mime?: string } | null;
        try {
          const { data, error } = await supabaseClient.rpc("get_receipt", { p_owner_key: key });
          if (error) continue;
          got = data;
        } catch (e) {
          continue;
        }
        // A newer load replaced the set while this one was fetching.
        if (pendingReceipts.current !== batch) return;
        batch.delete(key);
        if (!got || !got.b64) continue;
        const url = "data:" + (got.mime || "image/jpeg") + ";base64," + got.b64;
        receiptCache.current[key] = url;
        setters.overridesByYr((prev) => attachReceiptImages(prev, { [key]: url }));
      }
    }, [setters]);
    // The household as the server has it: the payload (receipt images put
    // back where this device already holds them), the receipt manifest, and
    // each field's version (null from a database that does not version them).
    // Resets the receipt bookkeeping to the server's manifest, as every load
    // always has.
    const fetchServer = async () => {
      if (idbRead.current) await idbRead.current;
      if (baseRead.current) await baseRead.current;
      // The manifest form: every receipt's key and fingerprint, no images.
      // A database from before it has only the zero-argument function, which
      // returns the images inline; that answer is handled below as well.
      let res = await supabaseClient.rpc("load_household", { p_receipt_bodies: false });
      if (res.error && /p_receipt_bodies|Could not find the function|function .*load_household.* does not exist/i.test(res.error.message || "")) {
        res = await supabaseClient.rpc("load_household");
      }
      const { data, error } = res;
      if (error) throw error;
      const payload = (data && data.data) || {};
      const versions: Record<string, string> | null = (data && data.versions && typeof data.versions === "object") ? data.versions : null;
      const receipts = (data && data.receipts) || [];
      const rmap: Record<string, string> = {};
      const pending = new Set<string>();
      receipts.forEach((r) => {
        if (!r || !r.ownerKey) return;
        if (r.b64) {
          rmap[r.ownerKey] = "data:" + (r.mime || "image/jpeg") + ";base64," + r.b64;
          return;
        }
        const held = idbReceipts.current[r.ownerKey];
        if (held && held.dataUrl && r.sig && held.sig === r.sig) rmap[r.ownerKey] = held.dataUrl;
        else pending.add(r.ownerKey);
      });
      pendingReceipts.current = pending;
      receiptCache.current = Object.assign({}, rmap);
      // Re-attach receipt images to the occurrences they belong to so the
      // rest of the app keeps seeing plain `attachment` data URLs.
      if (payload.overridesByYr && typeof payload.overridesByYr === "object") {
        Object.keys(payload.overridesByYr).forEach((year) => {
          const yOvs = payload.overridesByYr[year] || {};
          Object.keys(yOvs).forEach((k) => {
            const src = rmap["override:" + year + ":" + k];
            if (src) yOvs[k] = Object.assign({}, yOvs[k], { attachment: src });
          });
        });
      }
      return { payload, rmap, versions };
    };
    type ServerCopy = Awaited<ReturnType<typeof fetchServer>>;
    // Merges the fields the server has a newer version of into this device's
    // copy (sync-merge.ts), puts the result into state and makes the server's
    // copy the new base. `local` is this device's normalised copy when the
    // caller already has a newer one than state (a save retrying after a
    // merge). With clashes and onClash unset, nothing is applied: the caller
    // asks. `pending` means this device still has changes to send; `applied`
    // that state was changed, so a save has to wait for it to render (the
    // autosave does) — saving now would send the copy from before the merge.
    const mergeLoaded = (srv: ServerCopy, onClash: ClashRule | null = null, localIn: HouseholdPayload | null = null) => {
      const base = baseRef.current;
      const data = migrateHouseholdPayload(srv.payload, srv.payload.schemaVersion || 0);
      const keys = HOUSEHOLD_SYNCED_FIELDS.map((f) => f.key);
      const changed = keys.filter((k) => String(srv.versions[k] ?? "") !== String(base.versions[k] ?? ""));
      const captured = {};
      HOUSEHOLD_SYNCED_FIELDS.forEach(({ key, apply }) => {
        if (changed.includes(key)) apply(data[key], (v) => {
          captured[key] = v;
        });
      });
      const remote = normaliseFields(Object.assign({}, valuesRef.current, captured));
      const local = localIn || normaliseFields(valuesRef.current);
      const { merged, clashes } = mergeFields(changed, base.data, local, remote, onClash || "local");
      if (Object.keys(clashes).length && !onClash) return { kind: "diverged" as const, clashes, after: local, changed, applied: false };
      const rawOverrides = valuesRef.current.overridesByYr || {};
      let applied = false;
      changed.forEach((k) => {
        let v = merged[k];
        // Receipt images: a row this device has as it was merged keeps its own
        // image; any other row shows the server's (fetched later if needed).
        if (k === "overridesByYr") {
          const out = {};
          Object.keys(v || {}).forEach((y) => {
            out[y] = {};
            Object.keys(v[y] || {}).forEach((occ) => {
              const row = v[y][occ];
              const mine = rawOverrides[y] && rawOverrides[y][occ];
              const img = mine && sameRow(mine, row) ? (mine.attachment || srv.rmap["override:" + y + ":" + occ]) : srv.rmap["override:" + y + ":" + occ];
              out[y][occ] = img ? Object.assign({}, row, { attachment: img }) : row;
            });
          });
          v = out;
        }
        if (JSON.stringify(normaliseFields(Object.assign({}, valuesRef.current, { [k]: v }))[k]) !== JSON.stringify(local[k])) {
          setters[k](v);
          applied = true;
        }
      });
      const after = Object.assign({}, local, merged) as HouseholdPayload;
      const nextBase = { householdId: household.id, data: Object.assign({}, base.data, pickFields(remote, changed)), versions: srv.versions };
      setBase(nextBase);
      lastSavedAtRef.current = srv.payload.savedAt || null;
      writeMarker(SYNCED_AT_KEY, srv.payload.savedAt || null);
      const pending = keys.some((k) => JSON.stringify(after[k]) !== JSON.stringify(nextBase.data[k]));
      if (!pending) syncedSig.current = sigOf(after);
      return { kind: pending ? "pending" as const : "merged" as const, clashes, after, changed, applied };
    };
    // Sends what a merge left to send: now, when state already holds it, or
    // through the autosave once the merged state has rendered.
    const sendAfterMerge = (m: { applied: boolean }, silent = true) => {
      if (m.applied) {
        markUnsaved();
        setStatus("syncing");
        setMsg("Saving merged changes…");
        return Promise.resolve(true);
      }
      return saveDataRef.current(silent);
    };
    // Stops and asks (SyncDivergenceModal). `clashes` names the rows both
    // sides changed differently; null when there is no base to merge from and
    // the choice is between the two whole copies.
    const diverge = (srv: ServerCopy, clashes: Record<string, string[]> | null) => {
      setDivergence({ payload: srv.payload, rmap: srv.rmap, versions: srv.versions, clashes, names: clashes ? describeClashes(clashes, valuesRef.current, MONTHS, srv.payload) : null });
      markUnsaved();
      setStatus("error");
      setMsg(clashes ? "⚠ You and another member changed the same thing" : "⚠ Unsaved changes here and newer changes in the cloud");
    };
    const loadData = useCallback(async () => {
      if (!supabaseClient || !household) return false;
      // Flush any pending debounced save first — otherwise a pull-to-refresh
      // or "Reload from Cloud" inside the 2s autosave window silently
      // overwrites the just-made local edit with the server copy.
      //
      // Not while a save is already running, though: saves are serialised, and
      // the CONFLICT branch of a save calls this function, so awaiting another
      // save here would be waiting on the very save that is waiting on us. The
      // in-flight save is the flush; the timer is still cleared so it can't
      // fire into the middle of the load.
      if (saveTimer.current && initialized.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        if (!savingNow.current) await saveDataRef.current(true);
      }
      setStatus("syncing");
      setMsg("Loading…");
      try {
        const srv = await fetchServer();
        const { payload, versions } = srv;
        lastSavedAtRef.current = payload.savedAt || null;
        // Unsaved local edits must never be silently overwritten by the
        // server copy. Which resolution is safe depends on whether the cloud
        // moved on while this device was offline.
        if (readMarker(UNSAVED_KEY)) {
          const serverSavedAt = payload.savedAt || null;
          const lastAgreed = readMarker(SYNCED_AT_KEY);
          if (!serverSavedAt || serverSavedAt === lastAgreed) {
            // Nobody else changed anything — this device's copy is simply the
            // newer one. Push it instead of applying the older server state.
            initialized.current = true;
            const pushed = await saveDataRef.current(true);
            if (pushed) {
              toast("Synced the changes you made while offline.");
              fetchPendingReceipts();
              return true;
            }
            // Still can't reach the server: keep local state as-is rather
            // than replacing it with a copy we know is stale.
            setStatus("error");
            setMsg("⚠ Unsaved changes on this device — will retry");
            return false;
          }
          // Both sides moved. With the copy both started from, merge them row
          // by row: only two different edits to the same row need a person.
          loadAttempted.current = true;
          if (versions && baseRef.current && baseRef.current.householdId === household.id) {
            const m = mergeLoaded(srv);
            if (m.kind !== "diverged") {
              initialized.current = true;
              fetchPendingReceipts();
              if (m.kind === "pending") {
                const pushed = await sendAfterMerge(m);
                if (pushed) toast("Merged the changes you made while offline with everyone else's.");
                return pushed;
              }
              clearUnsaved();
              setStatus("ok");
              setMsg("Synced " + (new Date()).toLocaleTimeString());
              return true;
            }
            diverge(srv, m.clashes);
            return false;
          }
          // Without it there is no correct automatic answer, so stop and let
          // the user choose; local state is left untouched meanwhile.
          diverge(srv, null);
          return false;
        }
        adoptLoaded(applyPayload(payload), versions);
        writeMarker(SYNCED_AT_KEY, payload.savedAt || null);
        initialized.current = true;
        loadAttempted.current = true;
        // After the payload is in state, never before: an image attached to
        // an override the load then replaced would be gone from state while
        // receiptCache still listed it, and the next save would delete it
        // from the server.
        fetchPendingReceipts();
        setStatus("ok");
        setMsg("Synced " + (new Date()).toLocaleTimeString());
        return true;
      } catch (e: any) {
        loadAttempted.current = true;
        failedLoadSig.current = sigOf(normaliseFields(valuesRef.current));
        setStatus("error");
        setMsg("❌ " + e.message + (/load_household/.test(e.message || "") ? " — run supabase/schema.sql in your Supabase SQL editor to update the database." : ""));
        return false;
      }
    }, [household, applyPayload, fetchPendingReceipts]);
    const syncReceipts = useCallback(async () => {
      const current = collectAttachments();
      const cached = receiptCache.current;
      const parse = (dataUrl) => {
        const m = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl || "");
        return m ? { mime: m[1], b64: m[2] } : null;
      };
      for (const key of Object.keys(current)) {
        if (cached[key] === current[key]) continue;
        const img = parse(current[key]);
        if (!img) continue;
        const { error } = await supabaseClient.rpc("put_receipt", { p_owner_key: key, p_mime: img.mime, p_b64: img.b64 });
        if (error) throw error;
        cached[key] = current[key];
      }
      for (const key of Object.keys(cached)) {
        if (current[key]) continue;
        const { error } = await supabaseClient.rpc("delete_receipt", { p_owner_key: key });
        if (error) throw error;
        delete cached[key];
      }
    }, [collectAttachments]);
    // Sends only the fields that differ from the base, each with the version
    // it was based on. A field someone else wrote since is merged row by row
    // with theirs and sent again. true when saved; "diverged" when two edits
    // to the same row need a person; false when this database has no
    // save_household_fields (the caller saves the old way). `sent` is what
    // the server now holds, merges included.
    const saveFields = async (payload: HouseholdPayload): Promise<{ saved: true; sent: HouseholdPayload } | false | "diverged"> => {
      const keys = HOUSEHOLD_SYNCED_FIELDS.map((f) => f.key);
      let local = payload;
      for (let attempt = 0; attempt < 4; attempt++) {
        const base = baseRef.current;
        const changed = keys.filter((k) => JSON.stringify(local[k]) !== JSON.stringify(base.data[k]));
        if (!changed.length) return { saved: true, sent: local };
        const { data, error } = await supabaseClient.rpc("save_household_fields", {
          p_data: Object.assign({ schemaVersion: SCHEMA_VERSION }, pickFields(local, changed)),
          p_base: changed.reduce((o, k) => {
            o[k] = base.versions[k] ?? null;
            return o;
          }, {})
        });
        if (error) {
          if (/save_household_fields|Could not find the function/i.test(error.message || "")) {
            fieldsRpc.current = false;
            return false;
          }
          throw error;
        }
        if (data && Array.isArray(data.conflict)) {
          // Someone else wrote one of these fields since this device last saw
          // it. Take their copy, merge ours into it, and go again.
          const srv = await fetchServer();
          if (!srv.versions) return false;
          const m = mergeLoaded(srv, null, local);
          if (m.kind === "diverged") {
            diverge(srv, m.clashes);
            return "diverged";
          }
          fetchPendingReceipts();
          if (m.changed.length) toast("Merged changes another member made at the same time.");
          local = m.after;
          continue;
        }
        setBase({ householdId: household.id, data: Object.assign({}, base.data, pickFields(local, changed)), versions: (data && data.versions) || base.versions });
        if (data && data.savedAt) {
          lastSavedAtRef.current = data.savedAt;
          writeMarker(SYNCED_AT_KEY, data.savedAt);
        }
        return { saved: true, sent: local };
      }
      throw new Error("Other members kept saving at the same moment — will retry.");
    };
    const runSave = useCallback(async (silent = false) => {
      if (!supabaseClient || !household) return false;
      if (!silent) setStatus("syncing");
      savingNow.current = true;
      try {
        const payload = buildPayload();
        const byField = baseRef.current && baseRef.current.versions && baseRef.current.householdId === household.id && fieldsRpc.current;
        const saved = byField ? await saveFields(payload) : false;
        if (saved === "diverged") return false;
        const sent = saved ? saved.sent : payload;
        if (!saved) {
          const { data: newSavedAt, error } = await supabaseClient.rpc("save_household", {
            p_data: payload,
            p_expected_saved_at: lastSavedAtRef.current
          });
          if (error) throw error;
          if (newSavedAt) {
            lastSavedAtRef.current = newSavedAt;
            writeMarker(SYNCED_AT_KEY, newSavedAt);
          }
        }
        await syncReceipts();
        clearUnsaved();
        // Only on success: a failed save must leave the previous signature in
        // place so the retry still sees a difference and goes through.
        syncedSig.current = sigOf(sent);
        setStatus("ok");
        setMsg("Saved " + (new Date()).toLocaleTimeString());
        return true;
      } catch (e: any) {
        // Another member's save landed since this device last loaded —
        // pull their version instead of silently clobbering it, and say so.
        if (/^CONFLICT:/.test(e.message || "")) {
          setStatus("error");
          setMsg("⚠ Updated on another device — reloading the latest version…");
          await loadData();
          toast("Another device saved changes to this household — reloaded the latest version. Please redo your last change if it's missing.", "error");
          return false;
        }
        // Anything else (offline, server down, transient network) leaves the
        // edits on this device only. Remember that, so a later load can't
        // quietly overwrite them and a reconnect can retry.
        markUnsaved();
        setStatus("error");
        setMsg("❌ " + e.message);
        return false;
      } finally {
        savingNow.current = false;
      }
    }, [household, buildPayload, syncReceipts, loadData, clearUnsaved, markUnsaved]);
    const runSaveRef = useRef(runSave);
    useEffect(() => {
      runSaveRef.current = runSave;
    }, [runSave]);
    // Saves run one at a time. Two overlapping saves both quote the
    // `savedAt` they loaded with, so whichever commits second fails its own
    // conflict check — and the CONFLICT branch above recovers by reloading,
    // which throws away every edit made since the first save started. That is
    // this device losing its own work to itself: type, save, keep typing while
    // the request is still in the air on a slow connection, and the newer edit
    // vanishes a few seconds later, complete with a toast blaming another
    // device. Queuing behind the in-flight save costs nothing (the debounce
    // means the common case has an empty queue) and makes that impossible.
    //
    // The queued run goes through the ref rather than a captured closure so it
    // builds its payload from the state at the moment it actually runs — the
    // whole point is to include the edits made while it was waiting.
    const savingRef = useRef(null);
    const saveData = useCallback((silent = false) => {
      const next = (savingRef.current || Promise.resolve()).catch(() => {
      }).then(() => runSaveRef.current(silent));
      savingRef.current = next;
      return next;
    }, []);
    // loadData is declared before saveData, so it reaches the latest saveData
    // through a ref (also keeps loadData's identity stable across payload edits).
    const saveDataRef = useRef(saveData);
    useEffect(() => {
      saveDataRef.current = saveData;
    }, [saveData]);
    useEffect(() => {
      if (!household) {
        lastLoadedHousehold.current = null;
        initialized.current = false;
        receiptCache.current = {};
        lastSavedAtRef.current = null;
        return;
      }
      if (lastLoadedHousehold.current === household.id) return;
      lastLoadedHousehold.current = household.id;
      initialized.current = false;
      // Autosave stays disabled until a load succeeds (loadData flips
      // `initialized` on success) — saving after a failed load would overwrite
      // the household with this device's (possibly empty) local state. A manual
      // "Reload from Cloud" retries and re-enables autosave when it succeeds.
      loadData().then((ok) => {
        if (!ok) lastLoadedHousehold.current = null;
      });
    }, [household, loadData]);
    useEffect(() => {
      if (!household || !initialized.current) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        // Nothing to say. loadData sets initialized.current synchronously
        // while the setters it just called land a render later, so the act of
        // *loading* a household arrives here looking exactly like someone
        // editing it — and every launch used to push the cloud's own copy
        // straight back at it, advancing savedAt for every other device and
        // inviting a conflict none of them caused. Comparing content rather
        // than trusting the render that carried it also covers any other
        // route to a no-op save.
        if (sigOf(buildPayload()) === syncedSig.current && !receiptsDirty()) return;
        saveData(true);
      }, 2e3);
      return () => clearTimeout(saveTimer.current);
    // Derived from the table rather than listed by hand: a field left out of
    // this array is only ever saved as a passenger on somebody else's edit,
    // which is a silent failure and exactly how holidays shipped. The array's
    // length is fixed (HOUSEHOLD_FIELDS is a module constant), which is all
    // React requires of a dependency list.
    }, HOUSEHOLD_FIELDS.map((f) => values[f.key]));
    // --- resolving a divergence -------------------------------------------
    // Deliberately only reachable from an explicit user choice; nothing here
    // runs automatically, because either branch discards somebody's work.
    // With clashes (a row-level divergence) neither button discards anything
    // but the other side's version of the rows both changed: every other
    // change from both sides is merged in either way.
    const resolveClashes = async (onClash: ClashRule) => {
      const srv = { payload: divergence.payload, rmap: divergence.rmap, versions: divergence.versions };
      const m = mergeLoaded(srv, onClash);
      initialized.current = true;
      setDivergence(null);
      if (m.kind === "pending") return sendAfterMerge(m, false);
      clearUnsaved();
      setStatus("ok");
      setMsg("Synced " + (new Date()).toLocaleTimeString());
      return true;
    };
    const keepLocalChanges = useCallback(async () => {
      if (!divergence) return;
      if (divergence.clashes && baseRef.current) {
        if (await resolveClashes("local")) toast("Kept your version of those; everything else from both of you is in.");
        return;
      }
      // Adopt the server's savedAt so the conflict check passes — we are
      // knowingly overwriting it.
      lastSavedAtRef.current = divergence.payload.savedAt || null;
      // The same for the per-field check: the server's copy becomes the base,
      // so every field this device has differently is sent, and wins.
      if (divergence.versions && household) {
        const captured = {};
        const data = migrateHouseholdPayload(divergence.payload, divergence.payload.schemaVersion || 0);
        HOUSEHOLD_SYNCED_FIELDS.forEach(({ key, apply }) => apply(data[key], (v) => {
          captured[key] = v;
        }));
        setBase({ householdId: household.id, data: normaliseFields(Object.assign({}, valuesRef.current, captured)), versions: divergence.versions });
      }
      initialized.current = true;
      setDivergence(null);
      const ok = await saveDataRef.current(false);
      if (ok) toast("This device's version is now the shared one.");
    }, [divergence, household]);
    const discardLocalChanges = useCallback(async () => {
      if (!divergence) return;
      if (divergence.clashes && baseRef.current) {
        if (await resolveClashes("remote")) toast("Took their version of those; your other changes are kept.");
        return;
      }
      const { payload, rmap } = divergence;
      receiptCache.current = Object.assign({}, rmap);
      if (payload.overridesByYr && typeof payload.overridesByYr === "object") {
        Object.keys(payload.overridesByYr).forEach((year) => {
          const yOvs = payload.overridesByYr[year] || {};
          Object.keys(yOvs).forEach((k) => {
            const src = rmap["override:" + year + ":" + k];
            if (src) yOvs[k] = Object.assign({}, yOvs[k], { attachment: src });
          });
        });
      }
      adoptLoaded(applyPayload(payload), divergence.versions || null);
      lastSavedAtRef.current = payload.savedAt || null;
      writeMarker(SYNCED_AT_KEY, payload.savedAt || null);
      clearUnsaved();
      fetchPendingReceipts();
      initialized.current = true;
      setDivergence(null);
      setStatus("ok");
      setMsg("Synced " + (new Date()).toLocaleTimeString());
      toast("Using the cloud version. This device's unsaved changes were discarded.", "error");
    }, [divergence, household, applyPayload, clearUnsaved, fetchPendingReceipts]);

    // Another member's save, as it happens. Each save stamps the fields it
    // wrote in household_field_versions, which is in Supabase's Realtime
    // publication; a stamp this device doesn't already have means someone
    // else saved, and their changes are merged in (pullAndMerge) within a
    // second or two — instead of on this device's next reload, which is when
    // a partner's edit used to appear.
    const divergenceRef = useRef(divergence);
    divergenceRef.current = divergence;
    const pullTimer = useRef(null);
    const pull = useCallback(async () => {
      pullTimer.current = null;
      if (!initialized.current || divergenceRef.current || !baseRef.current || !baseRef.current.versions) return;
      // Mid-save or mid-edit: the save's own conflict check merges, so wait.
      if (savingNow.current || saveTimer.current) {
        pullTimer.current = setTimeout(pull, 1500);
        return;
      }
      try {
        const srv = await fetchServer();
        if (!srv.versions) return;
        const m = mergeLoaded(srv);
        if (m.kind === "diverged") {
          diverge(srv, m.clashes);
          return;
        }
        fetchPendingReceipts();
        if (m.kind === "pending") sendAfterMerge(m);
        else if (m.changed.length) {
          setStatus("ok");
          setMsg("Updated from another device " + (new Date()).toLocaleTimeString());
        }
      } catch (e) {
        // Offline or the server is unreachable: the next event, save or
        // reconnect catches up.
      }
    }, [household, fetchPendingReceipts]);
    useEffect(() => {
      if (!supabaseClient || !household || typeof supabaseClient.channel !== "function") return;
      const channel = supabaseClient.channel("cf-household-" + household.id)
        .on("postgres_changes", { event: "*", schema: "public", table: "household_field_versions", filter: "household_id=eq." + household.id }, (msg) => {
          const row = msg && msg.new;
          const base = baseRef.current;
          if (!base || !base.versions) return;
          // This device's own save, already recorded when it returned.
          if (row && row.field && base.versions[row.field] && Date.parse(base.versions[row.field]) === Date.parse(row.version)) return;
          if (pullTimer.current) clearTimeout(pullTimer.current);
          pullTimer.current = setTimeout(pull, 800);
        })
        .subscribe();
      return () => {
        if (pullTimer.current) clearTimeout(pullTimer.current);
        try {
          supabaseClient.removeChannel(channel);
        } catch (e) {
          // Already closed.
        }
      };
    }, [household && household.id, pull]);

    // Retry whenever the device plausibly has connectivity again. Without
    // this, a save that failed offline was never attempted again until the
    // user happened to make another edit.
    useEffect(() => {
      if (!household) return;
      const retry = () => {
        if (!readMarker(UNSAVED_KEY) || divergence) return;
        try {
          if (navigator.onLine === false) return;
        } catch (e) {
          // Some browsers don't expose onLine; assume we're online and let
          // the request decide.
        }
        if (initialized.current) saveDataRef.current(true);
        else loadData();
      };
      const onVisible = () => {
        if (document.visibilityState === "visible") retry();
      };
      window.addEventListener("online", retry);
      document.addEventListener("visibilitychange", onVisible);
      return () => {
        window.removeEventListener("online", retry);
        document.removeEventListener("visibilitychange", onVisible);
      };
    }, [household, loadData, divergence]);

    // Autosave is a 2-second trailing debounce, and a page that goes away
    // takes the pending timer with it. Type a figure and switch apps, lock the
    // phone, or close the tab inside those two seconds and the save never
    // happened — and nothing recorded that it hadn't, because the marker is
    // written when a save is *attempted and fails*, not when one is merely
    // scheduled. The next load then applied the server copy over the edit
    // without asking. On a phone, editing and immediately backgrounding the
    // app is the ordinary way to use it, not an edge case.
    //
    // So the debounce is flushed on the way out. `pagehide` is the reliable
    // end-of-page event on iOS (where `beforeunload` frequently does not
    // fire), and `visibilitychange` to hidden covers backgrounding without a
    // navigation. Both go through the same saveData the timer would have
    // called: a request started here is not guaranteed to finish, but an
    // unfinished one leaves the unsaved marker its failure path sets, which is
    // exactly what the next load needs to see.
    useEffect(() => {
      if (!household) return;
      const flush = () => {
        if (!saveTimer.current || !initialized.current || divergence) return;
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        // Mark first, then save. If the page dies mid-request the marker is
        // already on disk, so the edit is remembered rather than lost; a save
        // that does land clears it.
        markUnsaved();
        saveDataRef.current(true);
      };
      const onHide = () => {
        if (document.visibilityState === "hidden") flush();
      };
      document.addEventListener("visibilitychange", onHide);
      window.addEventListener("pagehide", flush);
      return () => {
        document.removeEventListener("visibilitychange", onHide);
        window.removeEventListener("pagehide", flush);
      };
    }, [household, divergence, markUnsaved]);

    // Edits made while autosave is disabled (i.e. the initial load failed) are
    // the exact case that used to vanish. Nothing will try to save them until
    // connectivity returns, so record that they exist.
    useEffect(() => {
      if (!household || !loadAttempted.current || initialized.current) return;
      // Receipt images being put back from IndexedDB change state without
      // changing anything the household owns; that is not unsaved work.
      if (failedLoadSig.current !== null && sigOf(normaliseFields(values)) === failedLoadSig.current && !receiptsDirty()) return;
      markUnsaved();
    // Every field, derived from the table — for the same reason the autosave
    // effect above derives its dependencies rather than listing them. A field
    // missing from this array is one whose offline edit nothing remembers, and
    // an unremembered edit is not kept back for the user to resolve: loadData
    // only reaches its divergence branch when the marker is set, so without it
    // the server copy is applied over the edit silently.
    }, HOUSEHOLD_FIELDS.map((f) => values[f.key]).concat([household, markUnsaved]));

    return { status, msg, saveData, loadData, unsaved, divergence, keepLocalChanges, discardLocalChanges };
  }

  // --- Each member's own preferences ---------------------------------------
  // State for MEMBER_PREF_FIELDS, loaded from and saved to the signed-in
  // member's own row. Deliberately far simpler than the household sync above:
  // nobody else writes this row, so there is no conflict to detect — only this
  // member's other devices, and the last one to change something is right.
  //
  // One marker makes offline edits safe: it is set when a change is waiting to
  // be saved and cleared when a save lands. A load that finds it set pushes
  // this device's values instead of applying the server's, so a preference
  // changed on a train is not replaced by the older copy the next time the app
  // opens.
  export const PREFS_UNSAVED_KEY = "cf_prefs_unsaved";
  export function useMemberPrefs(household) {
    const values = {} as MemberPrefs;
    const setterList = [];
    // useLS in a loop, safe for the same reason as useHouseholdState: the
    // table is a module constant, so the hooks never change number or order.
    for (const f of MEMBER_PREF_FIELDS) {
      const [value, set] = useLS(f.storage, f.initial);
      (values as Record<keyof MemberPrefs, unknown>)[f.key] = value;
      setterList.push(set);
    }
    const setters = useMemo(() => MEMBER_PREF_FIELDS.reduce((o, f, i) => {
      o[f.key] = setterList[i];
      return o;
    }, {} as Setters<MemberPrefs>), []);
    const valuesRef = useRef(values);
    valuesRef.current = values;
    const pick = (src) => MEMBER_PREF_FIELDS.reduce((o, f) => {
      o[f.key] = src[f.key];
      return o;
    }, {});
    // Which household's row has been loaded, and the last thing the server is
    // known to hold. Saving waits for the first: a device must not push its
    // stale local copy over the row before it has even read it.
    const loadedFor = useRef(null);
    const lastSent = useRef(null);
    const hid = household ? household.id : null;
    const push = useCallback(async () => {
      if (!supabaseClient || !loadedFor.current) return;
      const snapshot = pick(valuesRef.current);
      const { error } = await supabaseClient.rpc("save_my_preferences", { p: snapshot });
      if (error) return; // the marker stays, and the next change or reconnect retries
      lastSent.current = JSON.stringify(snapshot);
      if (JSON.stringify(pick(valuesRef.current)) === lastSent.current) writeMarker(PREFS_UNSAVED_KEY, null);
    }, []);
    useEffect(() => {
      loadedFor.current = null;
      if (!supabaseClient || !hid) return;
      let live = true;
      (async () => {
        let res;
        try {
          res = await supabaseClient.rpc("load_my_preferences");
        } catch (e) {
          return;
        }
        // A database from before member_preferences answers with an error.
        // Stay on this device's values and don't try to save either — every
        // save would fail the same way until the schema is re-run.
        if (!live || !res || res.error) return;
        loadedFor.current = hid;
        if (readMarker(PREFS_UNSAVED_KEY)) {
          push();
          return;
        }
        const data = res.data || {};
        const merged = Object.assign({}, valuesRef.current);
        MEMBER_PREF_FIELDS.forEach((f) => {
          if (data[f.key] === void 0) return;
          houseApply(f)(data[f.key], (v) => {
            (merged as Record<keyof MemberPrefs, unknown>)[f.key] = v;
            setters[f.key](v);
          });
        });
        // What was just applied is what the server holds, so the render it
        // causes is not an edit and must not be saved back.
        lastSent.current = JSON.stringify(pick(merged));
      })();
      return () => {
        live = false;
      };
    }, [hid, push, setters]);
    useEffect(() => {
      if (!hid || loadedFor.current !== hid) return;
      if (JSON.stringify(pick(values)) === lastSent.current) return;
      writeMarker(PREFS_UNSAVED_KEY, new Date().toISOString());
      const t = setTimeout(push, 800);
      return () => clearTimeout(t);
    }, MEMBER_PREF_FIELDS.map((f) => values[f.key]).concat([hid, push]));
    useEffect(() => {
      const retry = () => {
        if (readMarker(PREFS_UNSAVED_KEY)) push();
      };
      window.addEventListener("online", retry);
      return () => window.removeEventListener("online", retry);
    }, [push]);
    return { values, setters };
  }
