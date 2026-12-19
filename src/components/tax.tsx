// Plan → Tax: registered-account room (RRSP, TFSA, FHSA) checked against what
// the budget schedules into each account, and the year's spending in
// categories tagged for tax — printable as the year-end summary. The logic is
// src/lib/tax.ts; this is the screen.
import { NAME_MAX, NOTES_MAX } from "../lib/validate.js";
import { genId, useContext, useMemo, useState } from "../lib/runtime.js";
import { centsToDollars, dollarsToCents } from "../lib/migrate.js";
import { humanShortDate } from "../lib/dates.js";
import { downloadCSV, fmt, memberName, printView } from "../lib/format.js";
import { ExportBar } from "./export-bar.js";
import { HouseholdContext, autoFocusOnDesktop, useLS } from "../lib/app-data.js";
import { Card, ConfirmDialog, SectionTitle, SheetHandle } from "./primitives.js";
import { MoneyInput } from "./money-input.js";
import { toast } from "../lib/toast.js";
import { Icon } from "./icon.js";
import {
  FHSA_ANNUAL, FHSA_LIFETIME, RRSP_BUFFER, TAX_ACCOUNT_KINDS, TAX_TAGS, fhsaRoom, limitKnown, medicalThreshold,
  roomStatus, rrspDeadlineContributions, rrspFromIncome, rrspMax, scheduledContributions, taxKindLabel,
  taxYearSummary, tfsaCumulativeRoom, tfsaLimit, upsertRoom,
} from "../lib/tax.js";

export interface TaxViewProps {
  /** Flows by year, household-wide, reaching at least `days` ahead. */
  flowsAhead: (days: number) => Record<number, any[]>;
  activeYear: number;
  yearsConfigured: number[];
  categories: string[];
  taxRooms: any[];
  setTaxRooms: (f: any) => void;
  categoryTaxTags: Record<string, string>;
  setCategoryTaxTags: (f: any) => void;
  canWrite?: boolean;
  pushUndo?: (label: string, undo: () => void) => void;
}

const STATUS_TONE = { over: "bad", buffer: "warn", near: "warn", full: "good", ok: "good" };

export function TaxView({ flowsAhead, activeYear, yearsConfigured = [], categories = [], taxRooms = [], setTaxRooms, categoryTaxTags = {}, setCategoryTaxTags, canWrite = true, pushUndo = () => {} }: TaxViewProps) {
  const { members, sessionUser, logActivity } = useContext(HouseholdContext);
  const [year, setYear] = useState(activeYear);
  // Far enough ahead to see the first sixty days of next year, which count
  // toward this year's RRSP.
  const flows = useMemo(() => flowsAhead(430), [flowsAhead]);
  const years = useMemo(() => {
    const ys = new Set<number>([...yearsConfigured, activeYear, ...taxRooms.map((r) => r.year)]);
    return [...ys].filter((y) => Number.isFinite(y)).sort((a, b) => a - b);
  }, [yearsConfigured, activeYear, taxRooms]);
  const today = new Date();

  // ── Contribution room ────────────────────────────────────────────────────────
  const rows = taxRooms.filter((r) => r.year === year).map((r) => {
    const sched = scheduledContributions(flows, year, r.category);
    const st = roomStatus(r, sched.total);
    const toCome = sched.events.filter((ev) => ev.date > today).reduce((s, ev) => s + Math.abs(ev.amount), 0);
    const deadline = r.kind === "rrsp" ? rrspDeadlineContributions(flows, year, r.category) : 0;
    return { r, st, toCome, deadline };
  });
  const owners = [...new Set(rows.map((x) => x.r.owner || ""))];
  const blank = { id: null, owner: "", kind: "tfsa", year, room: "", contributed: "", category: "", note: "" };
  const [form, setForm] = useState(null);
  const [helper, setHelper] = useState({ birthYear: "", income: "", fhsaBefore: "", fhsaUnused: "" });
  const [confirmRemove, setConfirmRemove] = useState(null);
  const [formErr, setFormErr] = useState("");
  const memberNames = (members || []).map((m) => memberName(m.user_id, members, { selfId: sessionUser && sessionUser.id }))
    .filter(Boolean).map((n) => n.replace(/ \(you\)$/, ""));

  const openForm = (r) => {
    setFormErr("");
    setHelper({ birthYear: "", income: "", fhsaBefore: "", fhsaUnused: "" });
    setForm(r ? { ...r, room: String(centsToDollars(r.room || 0)), contributed: r.contributed ? String(centsToDollars(r.contributed)) : "" } : blank);
  };
  const saveForm = () => {
    const room = dollarsToCents(form.room || "0");
    if (!(room >= 0) || form.room === "") { setFormErr("Enter the room CRA shows for this year — $0 if there is none."); return; }
    const y = parseInt(form.year, 10);
    if (!(y >= 2009 && y <= 2100)) { setFormErr("Enter a year from 2009 on."); return; }
    const next = {
      id: form.id || genId(), owner: form.owner.trim(), kind: form.kind, year: y,
      room, contributed: dollarsToCents(form.contributed || "0"), category: form.category, note: form.note.trim(),
    };
    setTaxRooms((p) => upsertRoom(p, next));
    logActivity("tax", `${form.id ? "Updated" : "Added"} ${taxKindLabel(next.kind)} room for ${next.owner || "the household"}, ${y}`);
    setForm(null);
    setYear(y);
    toast(`${taxKindLabel(next.kind)} room saved.`);
  };
  const remove = (r) => {
    const prev = taxRooms;
    setTaxRooms((p) => p.filter((x) => x.id !== r.id));
    logActivity("tax", `Removed ${taxKindLabel(r.kind)} room for ${r.owner || "the household"}, ${r.year}`);
    pushUndo(`${taxKindLabel(r.kind)} room removed`, () => setTaxRooms(prev));
  };

  const helperLine = (() => {
    if (!form) return null;
    if (form.kind === "tfsa") {
      const by = parseInt(helper.birthYear, 10);
      const v = by > 1900 ? tfsaCumulativeRoom(by, parseInt(form.year, 10)) : null;
      return <>
        <label className="field-label" htmlFor="tax-help-born">Never contributed? Year of birth</label>
        <div className="cf-row cf-gap-8">
          <input maxLength={4} id="tax-help-born" className="field-input tax-help-input" inputMode="numeric" placeholder="1985" value={helper.birthYear}
            onChange={(e) => setHelper((h) => ({ ...h, birthYear: e.target.value.replace(/\D/g, "").slice(0, 4) }))} />
          {v !== null && <button className="cf-btn cf-btn--secondary cf-btn--compact" onClick={() => setForm((f) => ({ ...f, room: String(centsToDollars(v)) }))}>
            {"Use " + fmt(v)}
          </button>}
        </div>
        <div className="hint">{`Room builds every year from the year you turn 18 (or 2009), whether or not you open an account. ${form.year}'s limit is ${fmt(tfsaLimit(parseInt(form.year, 10)))}${limitKnown("tfsa", parseInt(form.year, 10)) ? "" : " (the latest announced)"}. Withdrawals come back as room the next January.`}</div>
      </>;
    }
    if (form.kind === "rrsp") {
      const inc = dollarsToCents(helper.income || "0");
      const v = inc > 0 ? rrspFromIncome(inc, parseInt(form.year, 10)) : null;
      return <>
        <label className="field-label" htmlFor="tax-help-income">{`Estimate from ${parseInt(form.year, 10) - 1} earned income`}</label>
        <div className="cf-row cf-gap-8">
          <MoneyInput id="tax-help-income" className="field-input tax-help-input" placeholder="0" value={helper.income}
            onChange={(v2) => setHelper((h) => ({ ...h, income: v2 }))} />
          {v !== null && <button className="cf-btn cf-btn--secondary cf-btn--compact" onClick={() => setForm((f) => ({ ...f, room: String(centsToDollars(v)) }))}>
            {"Use " + fmt(v)}
          </button>}
        </div>
        <div className="hint">{`18% of last year's earned income, up to ${fmt(rrspMax(parseInt(form.year, 10)))}, plus any room you didn't use — less a pension adjustment if you have a workplace plan. Your Notice of Assessment has the exact figure.`}</div>
      </>;
    }
    const v = fhsaRoom(dollarsToCents(helper.fhsaBefore || "0"), dollarsToCents(helper.fhsaUnused || "0"));
    return <>
      <div className="grid-2-12">
        <div>
          <label className="field-label" htmlFor="tax-help-fhsa-before">Put in before this year</label>
          <MoneyInput id="tax-help-fhsa-before" className="field-input" placeholder="0" value={helper.fhsaBefore}
            onChange={(v2) => setHelper((h) => ({ ...h, fhsaBefore: v2 }))} />
        </div>
        <div>
          <label className="field-label" htmlFor="tax-help-fhsa-unused">Unused from last year</label>
          <MoneyInput id="tax-help-fhsa-unused" className="field-input" placeholder="0" value={helper.fhsaUnused}
            onChange={(v2) => setHelper((h) => ({ ...h, fhsaUnused: v2 }))} />
        </div>
      </div>
      <div className="cf-row cf-gap-8 mt-8">
        <button className="cf-btn cf-btn--secondary cf-btn--compact" onClick={() => setForm((f) => ({ ...f, room: String(centsToDollars(v)) }))}>{"Use " + fmt(v)}</button>
      </div>
      <div className="hint">{`${fmt(FHSA_ANNUAL)} a year, plus up to ${fmt(FHSA_ANNUAL)} carried forward, and ${fmt(FHSA_LIFETIME)} in a lifetime.`}</div>
    </>;
  })();

  const roomCard = <Card className="mb-20">
    <div className="cf-row-between tax-head">
      <SectionTitle className="mb-0" help="The room CRA reports for each registered account — in My Account, or on your Notice of Assessment for an RRSP — and what your budget puts into it. Link an account to the category you budget its contributions under, and scheduled payments count against the room as the year goes.">
        Contribution room
      </SectionTitle>
      <div className="cf-row cf-gap-8 tax-actions">
        <select aria-label="Tax year" className="field-input tax-year-select" value={year} onChange={(e) => setYear(parseInt(e.target.value, 10))}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        {canWrite && <button className="cf-btn cf-btn--primary cf-btn--md cf-btn--nowrap" onClick={() => openForm(null)}>+ Add room</button>}
      </div>
    </div>
    {rows.length === 0
      ? <div className="hint mt-12">
        {`No room recorded for ${year}. Add each person's RRSP, TFSA and FHSA room — and the category you budget contributions under — and you'll be warned before a scheduled contribution goes over.`}
      </div>
      : owners.map((owner) => <div key={owner} className="tax-owner">
        {owners.length > 1 || owner ? <h3 className="cf-section-title-text tax-owner-name">{owner || "Household"}</h3> : null}
        {rows.filter((x) => (x.r.owner || "") === owner).sort((a, b) => TAX_ACCOUNT_KINDS.findIndex((k) => k.id === a.r.kind) - TAX_ACCOUNT_KINDS.findIndex((k) => k.id === b.r.kind)).map(({ r, st, toCome, deadline }) =>
          <div key={r.id} className="tax-room-row" data-status={st.status}>
            <div className="tax-room-main">
              <div className="cf-row-between">
                <div className="tax-room-kind">{taxKindLabel(r.kind)}</div>
                <div className="tax-room-fig">
                  {fmt(st.used)}<span className="tax-room-of">{" of "}{fmt(st.room)}</span>
                </div>
              </div>
              <div className="tax-bar" role="img" aria-label={`${taxKindLabel(r.kind)}: ${st.pct}% of the room used`}>
                <div className="tax-bar-fill" data-tone={STATUS_TONE[st.status]} style={{ width: st.pct + "%" }} />
              </div>
              <div className="hint tax-room-detail">
                {r.contributed > 0 && `${fmt(r.contributed)} put in already`}
                {r.contributed > 0 && st.scheduled > 0 && " · "}
                {st.scheduled > 0 && `${fmt(st.scheduled)} in ${r.category}${toCome > 0 ? ` (${fmt(toCome)} still to come)` : ""}`}
                {!r.category && " · not linked to a budget category"}
                {r.note ? " · " + r.note : ""}
              </div>
              <div className="tax-room-status" data-tone={STATUS_TONE[st.status]} role={st.status === "over" ? "alert" : undefined}>
                {st.status === "over" && `Over by ${fmt(st.over)}${r.kind === "rrsp" ? ` — ${fmt(st.taxable)} past the ${fmt(RRSP_BUFFER)} allowance` : ""}. CRA charges 1% a month on the excess (${fmt(st.penaltyMonthly)}/mo) until it comes out.`}
                {st.status === "buffer" && `${fmt(st.over)} over, inside the ${fmt(RRSP_BUFFER)} RRSP allowance — no tax, but no deduction for it either.`}
                {st.status === "full" && "Room used exactly."}
                {(st.status === "near" || st.status === "ok") && `${fmt(st.remaining)} left`}
              </div>
              {deadline > 0 && <div className="hint">{`Plus ${fmt(deadline)} scheduled in the first 60 days of ${year + 1}, which can be deducted for ${year} or carried forward.`}</div>}
            </div>
            {canWrite && <div className="tax-room-btns">
              <button className="link-btn-sm" onClick={() => openForm(r)} aria-label={`Edit ${r.owner ? r.owner + "'s " : ""}${taxKindLabel(r.kind)} room`}>Edit</button>
              <button className="link-btn-sm" onClick={() => setConfirmRemove(r)} aria-label={`Remove ${r.owner ? r.owner + "'s " : ""}${taxKindLabel(r.kind)} room`}>Remove</button>
            </div>}
          </div>)}
      </div>)}
  </Card>;

  // ── Tax summary ──────────────────────────────────────────────────────────────
  const summary = useMemo(() => taxYearSummary(flows, year, categoryTaxTags), [flows, year, categoryTaxTags]);
  const tagged = categories.filter((c) => categoryTaxTags[c]);
  // Open until something is tagged; after that the summary is the point.
  const [showTagsPref, setShowTags] = useLS("cf_tax_tags_open", null);
  const showTags = showTagsPref === null ? Object.keys(categoryTaxTags || {}).length === 0 : !!showTagsPref;
  const [medIncome, setMedIncome] = useState("");
  const setTag = (cat, tag) => {
    setCategoryTaxTags((p) => {
      const n = { ...(p || {}) };
      if (tag) n[cat] = tag; else delete n[cat];
      return n;
    });
  };
  const summaryCSV = () => downloadCSV(
    `CashFlow_Tax_${year}.csv`,
    summary.rows.flatMap((r) => r.events.map((ev) => [r.label, r.line, ev.category, `${ev.date.getFullYear()}-${String(ev.date.getMonth() + 1).padStart(2, "0")}-${String(ev.date.getDate()).padStart(2, "0")}`, ev.desc, centsToDollars(Math.abs(ev.amount)), ev.date > today ? "scheduled" : ""])),
    ["Tag", "Line", "Category", "Date", "Description", "Amount", "Status"]
  );
  const medical = summary.rows.find((r) => r.id === "medical");
  const medFloor = medIncome ? medicalThreshold(dollarsToCents(medIncome), year) : null;

  const summaryCard = <Card className="mb-20 tax-summary">
    <div className="cf-row-between tax-head">
      <SectionTitle className="mb-0" help="Your budget's spending in the categories you tag below, grouped by the line of the return it belongs on. A record for your taxes, not advice: what is deductible depends on your situation, and the receipts are what count.">
        {`Tax summary ${year}`}
      </SectionTitle>
      {summary.rows.length > 0 && <ExportBar onCSV={summaryCSV} onPrint={() => printView(`CashFlow Tax summary ${year}`)} />}
    </div>
    {summary.rows.length === 0
      ? <div className="hint mt-12">
        {tagged.length === 0
          ? "Tag the categories you spend on for tax reasons — donations, medical, child care — and the year's total for each lands here, ready to print at tax time."
          : `Nothing spent in a tagged category in ${year}.`}
      </div>
      : <div className="tax-summary-list mt-12">
        {summary.rows.map((r) => <div key={r.id} className="tax-sum-row">
          <div className="cf-row-between">
            <div>
              <div className="tx-sb">{r.label}</div>
              <div className="hint">{r.line}{r.credit ? " · a credit" : " · a deduction"}</div>
            </div>
            <div className="tax-sum-amt">{fmt(r.total)}</div>
          </div>
          <div className="tax-sum-cats">
            {r.categories.map((c) => <div key={c.name} className="cf-row-between hint">
              <span>{c.name}{` · ${c.count} payment${c.count === 1 ? "" : "s"}`}</span>
              <span>{fmt(c.total)}</span>
            </div>)}
            {r.refunds > 0 && <div className="hint">{`${fmt(r.refunds)} came back as refunds; claim what you paid less what was refunded.`}</div>}
          </div>
        </div>)}
        <div className="cf-row-between tax-sum-total">
          <span className="tx-sb">Total</span>
          <span className="tax-sum-amt">{fmt(summary.total)}</span>
        </div>
        {(() => {
          const toCome = summary.rows.reduce((s, r) => s + r.events.filter((ev) => ev.date > today).reduce((a, ev) => a + Math.abs(ev.amount), 0), 0);
          return toCome > 0 ? <div className="hint">{`Includes ${fmt(toCome)} scheduled after today.`}</div> : null;
        })()}
        {medical && <div className="tax-med" data-noprint={true}>
          <label className="field-label" htmlFor="tax-med-income">Medical: your net income, to see what counts</label>
          <MoneyInput id="tax-med-income" className="field-input tax-help-input" placeholder="0" value={medIncome} onChange={setMedIncome} />
          {medFloor !== null && <div className="hint">
            {medical.total > medFloor
              ? `Expenses over ${fmt(medFloor)} count — about ${fmt(medical.total - medFloor)} of ${fmt(medical.total)}.`
              : `Under the ${fmt(medFloor)} threshold, so none of it counts on its own. Pooling the family's expenses on one return can get over it.`}
          </div>}
        </div>}
      </div>}
    <div className="tax-tags" data-noprint={true}>
      <button className="link-btn-sm tax-tags-toggle" aria-expanded={showTags ? "true" : "false"} onClick={() => setShowTags(!showTags)}>
        {`Tax tags on categories${tagged.length ? ` (${tagged.length})` : ""}`}
        <Icon name="chevron-down" size={16} />
      </button>
      {showTags && <div className="tax-tag-grid">
        {categories.map((c) => <label key={c} className="tax-tag-row">
          <span className="tax-tag-cat">{c}</span>
          <select className="field-input tax-tag-select" aria-label={`Tax tag for ${c}`} value={categoryTaxTags[c] || ""} disabled={!canWrite} onChange={(e) => setTag(c, e.target.value)}>
            <option value="">—</option>
            {TAX_TAGS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>)}
      </div>}
    </div>
  </Card>;

  const formModal = form && <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Contribution room">
    <div className="modal-card oem-card" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") setForm(null); }}>
      <SheetHandle onDismiss={() => setForm(null)} />
      <SectionTitle>{form.id ? "Edit room" : "Add room"}</SectionTitle>
      <div className="grid-2-12">
        <div>
          <label className="field-label" htmlFor="tax-owner">Whose</label>
          <input maxLength={NAME_MAX} id="tax-owner" className="field-input" list="tax-owner-names" placeholder="e.g. Sam" autoFocus={autoFocusOnDesktop()}
            value={form.owner} onChange={(e) => setForm((f) => ({ ...f, owner: e.target.value }))} />
          <datalist id="tax-owner-names">{memberNames.map((n) => <option key={n} value={n} />)}</datalist>
        </div>
        <div>
          <label className="field-label" htmlFor="tax-kind">Account</label>
          <select id="tax-kind" className="field-input" value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}>
            {TAX_ACCOUNT_KINDS.map((k) => <option key={k.id} value={k.id} title={k.long}>{k.label}</option>)}
          </select>
        </div>
      </div>
      <div className="grid-2-12 mt-12">
        <div>
          <label className="field-label" htmlFor="tax-year">Year</label>
          <input maxLength={4} id="tax-year" className="field-input" inputMode="numeric" value={form.year}
            onChange={(e) => setForm((f) => ({ ...f, year: e.target.value.replace(/\D/g, "").slice(0, 4) }))} />
        </div>
        <div>
          <label className="field-label" htmlFor="tax-room">Room for the year</label>
          <MoneyInput id="tax-room" className="field-input" placeholder="0" value={form.room} onChange={(v) => setForm((f) => ({ ...f, room: v }))} />
        </div>
      </div>
      <div className="tax-helper mt-12">{helperLine}</div>
      <div className="grid-2-12 mt-12">
        <div>
          <label className="field-label" htmlFor="tax-contributed">Put in outside the budget</label>
          <MoneyInput id="tax-contributed" className="field-input" placeholder="0" value={form.contributed} onChange={(v) => setForm((f) => ({ ...f, contributed: v }))} />
        </div>
        <div>
          <label className="field-label" htmlFor="tax-category">Budget category for contributions</label>
          <select id="tax-category" className="field-input" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
            <option value="">None</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>
      <div className="mt-12">
        <label className="field-label" htmlFor="tax-note">Note</label>
        <input maxLength={NOTES_MAX} id="tax-note" className="field-input" placeholder={`optional — e.g. from the ${parseInt(form.year, 10) - 1 || ""} Notice of Assessment`} value={form.note}
          onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
      </div>
      {formErr && <div className="form-err-text mt-8" role="alert">{formErr}</div>}
      <div className="cf-row cf-gap-8 mt-16 justify-end">
        <button className="cf-btn cf-btn--secondary" onClick={() => setForm(null)}>Cancel</button>
        <button className="cf-btn cf-btn--primary" onClick={saveForm}>Save</button>
      </div>
    </div>
  </div>;

  return <>
    {roomCard}
    {summaryCard}
    {formModal}
    {confirmRemove && <ConfirmDialog
      title="Remove this room?"
      message={`${confirmRemove.owner ? confirmRemove.owner + "'s " : ""}${taxKindLabel(confirmRemove.kind)} room for ${confirmRemove.year} will be removed.`}
      confirmLabel="Remove"
      onConfirm={() => { remove(confirmRemove); setConfirmRemove(null); }}
      onCancel={() => setConfirmRemove(null)}
    />}
    <div className="hint tax-foot" data-noprint={true}>{`Limits as of ${humanShortDate(new Date(2026, 0, 1).toISOString().slice(0, 10))}: TFSA ${fmt(tfsaLimit(2026))}, RRSP up to ${fmt(rrspMax(2026))}, FHSA ${fmt(FHSA_ANNUAL)}. A record for your taxes, not tax advice.`}</div>
  </>;
}
