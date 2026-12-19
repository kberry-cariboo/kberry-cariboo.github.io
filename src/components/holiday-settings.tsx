// Statutory holidays: region, the year's list and custom days.
import { NAME_MAX } from "../lib/validate.js";
import { useState } from "../lib/runtime.js";
import { DEFAULT_HOLIDAY_REGION, HOLIDAY_REGIONS, fetchHolidayYear, holidayRegion, holidayRowsForYear, holidayYearForEditing, isYearStored, mergeFetchedHolidays } from "../lib/holidays.js";
import { parseDate } from "../lib/dates.js";
import { WEEKDAYS } from "../lib/app-data.js";
import { Card, ConfirmDialog, FieldLabel, HelpTip, SectionTitle } from "./primitives.js";
import { toast } from "../lib/toast.js";
import { DateField } from "./date-field.js";
  export interface HolidaySettingsProps {
    holidays?: Record<string, any>;
    setHolidays: (...args: any[]) => any;
    years?: any[];
    activeYear: number;
    isOffline?: boolean;
    holidayRegionCode?: string;
    setHolidayRegionCode?: (...args: any[]) => any;
  }
  // Settings → Statutory Holidays. Exists so the dates driving the payroll
  // deposit marker are visible and correctable rather than an invisible rule:
  // this is the one place that answers "what does the app think a holiday is?".
  //
  // A year is shown from whatever holidaysForYear resolves — the household's
  // stored list if it has one, the computed rules if not — and the first edit
  // to an unstored year materialises the rules into the store so nothing is
  // lost. Rows say where they came from, because "built-in" and "I typed this"
  // are different kinds of trust.
  export function HolidaySettings({ holidays = {}, setHolidays, years = [], activeYear, isOffline = false, holidayRegionCode = DEFAULT_HOLIDAY_REGION, setHolidayRegionCode = () => {
  } }: HolidaySettingsProps) {
    const [year, setYear] = useState(() => (years.includes(activeYear) ? activeYear : years[0] || (new Date()).getFullYear()));
    const [form, setForm] = useState(null);
    const [err, setErr] = useState("");
    const [busy, setBusy] = useState(false);
    const [fetchMsg, setFetchMsg] = useState("");
    const [confirmFetch, setConfirmFetch] = useState(false);
    const [confirmReset, setConfirmReset] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(null);
    // Read straight from the prop rather than the module registry: the same
    // resolution the budget uses (stored year, else the computed rules), with
    // no render-time write into shared state.
    const rows = holidayRowsForYear(year, holidays);
    const stored = isYearStored(year, holidays);
    const manualCount = rows.filter((r) => r.source === "manual").length;
    const writeYear = (days) => {
      setHolidays((prev) => ({ ...prev, [year]: days }));
    };
    const startAdd = () => {
      setErr("");
      setForm({ mode: "add", date: `${year}-01-01`, name: "", optional: false, original: null });
    };
    const startEdit = (row) => {
      setErr("");
      setForm({ mode: "edit", date: row.date, name: row.name, optional: row.optional, original: row.date });
    };
    const saveForm = () => {
      const name = (form.name || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return setErr("Pick a date.");
      if (Number(form.date.slice(0, 4)) !== Number(year)) return setErr(`That date isn't in ${year}. Switch year first, or pick a date in ${year}.`);
      if (!name) return setErr("Give it a name — it's what the deposit marker says.");
      const days = holidayYearForEditing(year, holidays);
      if (form.original && form.original !== form.date) delete days[form.original];
      days[form.date] = { name, optional: !!form.optional, source: "manual" };
      writeYear(days);
      setForm(null);
      setErr("");
      toast(form.mode === "add" ? "Holiday added" : "Holiday updated");
    };
    const removeDate = (date) => {
      const days = holidayYearForEditing(year, holidays);
      delete days[date];
      // Left as an empty object rather than removed: an absent year falls back
      // to the computed rules, which is the opposite of what deleting the last
      // row asks for. (Stored as a holiday_years row with no holidays rows.)
      writeYear(days);
      toast("Holiday removed");
    };
    const runFetch = async () => {
      setConfirmFetch(false);
      setBusy(true);
      setFetchMsg("");
      try {
        const fetched = await fetchHolidayYear(year, holidayRegionCode);
        const res = mergeFetchedHolidays(stored ? holidayYearForEditing(year, holidays) : {}, fetched);
        writeYear(res.days);
        const bits = [`${Object.keys(res.days).length} dates for ${year}`];
        if (res.added) bits.push(`${res.added} new`);
        if (res.updated) bits.push(`${res.updated} changed`);
        if (res.removed) bits.push(`${res.removed} no longer listed`);
        if (res.kept) bits.push(`${res.kept} of your own kept`);
        setFetchMsg("\u2705 " + bits.join(" \u00b7 "));
      } catch (e: any) {
        setFetchMsg("\u274c " + (e.message || "Couldn't fetch the holiday list."));
      }
      setBusy(false);
    };
    const sourceChip = (source) => {
      const label = source === "manual" ? "Added here" : source === "published" ? "Published" : "Built-in";
      return <span className={"holiday-chip holiday-chip--" + source}>{label}</span>;
    };
    const weekdayOf = (dateStr) => WEEKDAYS[(parseDate(dateStr) || new Date()).getDay()];
    return <Card id="sec-holidays" className="mb-20">
      <SectionTitle
        help="Payroll that falls on one of these is marked in the budget with the day it is actually deposited — the last banking day before. The list starts from British Columbia's rules, including the two the province lists as optional; fetch a year to replace it with the published dates, or add and edit dates yourself."
      >
        Statutory Holidays
      </SectionTitle>
      <div className="cf-row cf-gap-8 cf-wrap mb-12">
        {years.map((y) => <button
          key={y}
          onClick={() => {
            setYear(y);
            setForm(null);
            setFetchMsg("");
            setErr("");
          }}
          className="holiday-year-pill"
          aria-pressed={y === year}
          data-active={y === year}
        >
          {y}
        </button>)}
      </div>
      <div className="cf-row cf-gap-8 cf-wrap mb-12">
        <label className="txm" htmlFor="holiday-region">Province or territory</label>
        <select
          id="holiday-region"
          className="field-input settings-input flex-fixed-240"
          value={holidayRegionCode}
          onChange={(e) => setHolidayRegionCode(e.target.value)}
        >
          {HOLIDAY_REGIONS.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
        </select>
      </div>
      <div className="txl mb-12">
        {rows.length}
        {" date"}
        {rows.length === 1 ? "" : "s"}
        {" for "}
        {year}
        {" \u00b7 "}
        {stored ? `saved in your household${manualCount ? `, ${manualCount} added here` : ""}` : `computed from ${holidayRegion(holidayRegionCode).name}'s general rules`}
      </div>
      {!stored && <div className="italic-hint mb-12">
        The built-in list is worked out from the province's usual rules, so it can differ from a given year's published one — rules change and one-off days get proclaimed. Fetch below replaces it with what canada-holidays.ca lists, and every date can be edited or removed by hand.
      </div>}
      {rows.length === 0 && <div className="italic-hint mb-12">
        {"No holidays for "}
        {year}
        . Payroll on a weekday will be treated as deposited that day.
      </div>}
      {rows.length > 0 && <div className="holiday-list mb-12">
        {rows.map((row) => <div key={row.date} className="holiday-row">
          <div className="holiday-date cf-text-mono-13">
            {row.date}
            <span className="holiday-weekday">{weekdayOf(row.date)}</span>
          </div>
          <div className="holiday-name">
            {row.name}
            {row.optional && <span className="holiday-chip holiday-chip--optional">Optional</span>}
          </div>
          {sourceChip(row.source)}
          <div className="cf-row cf-gap-6">
            <button
              onClick={() => startEdit(row)}
              className="cf-btn cf-btn--secondary cf-btn--compact"
              aria-label={`Edit ${row.name}`}
            >
              Edit
            </button>
            <button
              onClick={() => setConfirmDelete(row)}
              className="holiday-remove-btn"
              aria-label={`Remove ${row.name}`}
            >
              Remove
            </button>
          </div>
        </div>)}
      </div>}
      {form && <div className="holiday-form mb-12">
        <div className="cf-row cf-gap-10 cf-wrap">
          <div>
            <FieldLabel htmlFor="holiday-date">Date</FieldLabel>
            <DateField
              id="holiday-date"

              className="field-input"
              value={form.date}
              onChange={(e) => {
              setForm((f) => ({ ...f, date: e.target.value }));
              setErr("");
            }}
            />
          </div>
          <div className="flex-1 min-w-0">
            <FieldLabel htmlFor="holiday-name">Name</FieldLabel>
            <input maxLength={NAME_MAX}
              id="holiday-name"
              className="field-input"
              placeholder="e.g. Family Day"
              value={form.name}
              onChange={(e) => {
              setForm((f) => ({ ...f, name: e.target.value }));
              setErr("");
            }}
              onKeyDown={(e) => {
              if (e.key === "Enter") saveForm();
            }}
            />
          </div>
        </div>
        <div className="checkbox-help-row mt-10">
          <label className="goal-checkbox-label">
            <input
              type="checkbox"
              className="checkbox-16"
              checked={!!form.optional}
              onChange={(e) => setForm((f) => ({ ...f, optional: e.target.checked }))}
            />
            Optional holiday
          </label>
          <HelpTip
            label="Optional holiday"
            text="BC lists Easter Monday and Boxing Day as optional — not every employer or bank observes them. They still count for the deposit date here; the label is so you can tell them apart."
          />
        </div>
        {err && <div className="field-error-text mt-8" role="alert">{err}</div>}
        <div className="cf-row cf-gap-8 mt-12">
          <button onClick={saveForm} className="cf-btn cf-btn--primary cf-btn--md">
            {form.mode === "add" ? "Add holiday" : "Save holiday"}
          </button>
          <button
            onClick={() => {
            setForm(null);
            setErr("");
          }}
            className="cf-btn cf-btn--secondary cf-btn--md"
          >
            Cancel
          </button>
        </div>
      </div>}
      <div className="cf-row cf-gap-8 cf-wrap">
        {!form && <button onClick={startAdd} className="cf-btn cf-btn--secondary cf-btn--md">
          + Add holiday
        </button>}
        <button
          onClick={() => setConfirmFetch(true)}
          disabled={busy || isOffline}
          title={isOffline ? "You're offline — fetching the published list needs a connection." : void 0}
          className="cf-btn cf-btn--secondary cf-btn--md"
        >
          {busy ? "Fetching\u2026" : `Fetch ${year} for ${holidayRegion(holidayRegionCode).code} from canada-holidays.ca`}
        </button>
        {stored && <button
          onClick={() => setConfirmReset(true)}
          className="cf-btn cf-btn--secondary cf-btn--md"
        >
          Reset to built-in
        </button>}
      </div>
      <div role="status" aria-live="polite">
        {fetchMsg && <div
          className="backup-msg"
          style={{ color: fetchMsg.startsWith("\u2705") ? "var(--greenDk)" : "var(--red)" }}
        >
          {fetchMsg}
        </div>}
      </div>
      {confirmFetch && <ConfirmDialog
        title={`Fetch ${year} holidays?`}
        message={`Replaces the published dates for ${year} with what canada-holidays.ca lists for ${holidayRegion(holidayRegionCode).name}, including its optional holidays.${manualCount ? ` The ${manualCount} date${manualCount === 1 ? "" : "s"} you added here are kept.` : ""} Published dates you removed earlier will come back.`}
        confirmLabel="Fetch"
        confirmVariant="primary"
        onConfirm={runFetch}
        onCancel={() => setConfirmFetch(false)}
      />}
      {confirmReset && <ConfirmDialog
        title={`Reset ${year} to the built-in rules?`}
        message={`Drops your stored list for ${year}, including anything added or edited by hand, and goes back to the dates the app works out from British Columbia's rules.`}
        confirmLabel="Reset"
        onConfirm={() => {
          setHolidays((prev) => {
            const next = { ...prev };
            delete next[year];
            delete next[String(year)];
            return next;
          });
          setConfirmReset(false);
          setFetchMsg("");
          toast(`${year} reset to the built-in holidays`);
        }}
        onCancel={() => setConfirmReset(false)}
      />}
      {confirmDelete && <ConfirmDialog
        title="Remove this holiday?"
        message={`${confirmDelete.name} on ${confirmDelete.date} stops counting as a closed day, so payroll dated then will show as deposited that day.`}
        confirmLabel="Remove"
        onConfirm={() => {
          removeDate(confirmDelete.date);
          setConfirmDelete(null);
        }}
        onCancel={() => setConfirmDelete(null)}
      />}
    </Card>;
  }
