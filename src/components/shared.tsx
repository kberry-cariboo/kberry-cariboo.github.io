// Plan → Shared: costs split between people, who owes whom, and settling up.
// The arithmetic is src/lib/split.ts; this is the screen.
import { NAME_MAX, NOTES_MAX } from "../lib/validate.js";
import { genId, useContext, useMemo, useState } from "../lib/runtime.js";
import { centsToDollars, dollarsToCents } from "../lib/migrate.js";
import { humanShortDate, isOutflowEvent, todayStr } from "../lib/dates.js";
import { downloadCSV, fmt, memberName, printView } from "../lib/format.js";
import { ExportBar } from "./export-bar.js";
import { HouseholdContext, autoFocusOnDesktop } from "../lib/app-data.js";
import { Card, ConfirmDialog, SectionTitle, SheetHandle } from "./primitives.js";
import { MoneyInput } from "./money-input.js";
import { toast } from "../lib/toast.js";
import { balances, equalShares, peopleOf, percentShares, settlement, simplifyDebts, validateItem } from "../lib/split.js";
import { DateField } from "./date-field.js";

export interface SharedViewProps {
  sharedItems: any[];
  setSharedItems: (f: any) => void;
  /** Flows by year, for "fill from a budget payment". */
  yearFlows: Record<number, any[]>;
  canWrite?: boolean;
  pushUndo?: (label: string, undo: () => void) => void;
}

const MODES = [["equal", "Equally"], ["amounts", "By amount"], ["percent", "By %"]];

export function SharedView({ sharedItems = [], setSharedItems, yearFlows = {}, canWrite = true, pushUndo = () => {} }: SharedViewProps) {
  const { members, sessionUser, logActivity } = useContext(HouseholdContext);
  const memberNames = useMemo(() => (members || []).map((m) => memberName(m.user_id, members, { selfId: sessionUser && sessionUser.id }))
    .filter(Boolean).map((n) => n.replace(/ \(you\)$/, "")), [members, sessionUser]);
  const people = useMemo(() => peopleOf(sharedItems, memberNames), [sharedItems, memberNames]);
  const bal = useMemo(() => balances(sharedItems), [sharedItems]);
  const pay = useMemo(() => simplifyDebts(bal), [bal]);
  const items = useMemo(() => [...sharedItems].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id))), [sharedItems]);

  // Recent outgoing budget payments, to start a shared cost from.
  const recent = useMemo(() => {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const out = [];
    [from.getFullYear(), now.getFullYear()].filter((y, i, a) => a.indexOf(y) === i).forEach((y) => {
      (yearFlows[y] || []).forEach((ev) => {
        if (ev._leg || ev.type === "transfer" || !isOutflowEvent(ev) || ev.date < from || ev.date > now) return;
        out.push(ev);
      });
    });
    return out.sort((a, b) => b.date - a.date).slice(0, 40);
  }, [yearFlows]);

  // ── Form ─────────────────────────────────────────────────────────────────────
  const [form, setForm] = useState(null);
  const [err, setErr] = useState("");
  const [newPerson, setNewPerson] = useState("");
  const blank = () => ({
    id: null, desc: "", amount: "", date: todayStr(), paidBy: people[0] || "", mode: "equal",
    with: Object.fromEntries(people.map((p) => [p, true])), amounts: {}, pcts: {}, occurrenceId: "", note: "",
  });
  const openForm = (it) => {
    setErr("");
    setNewPerson("");
    if (!it) { setForm(blank()); return; }
    const shares = it.shares || [];
    const even = equalShares(it.amount, shares.map((s) => s.person));
    const isEven = even.length === shares.length && even.every((s, i) => s.amount === shares[i].amount && s.person === shares[i].person);
    setForm({
      id: it.id, desc: it.desc, amount: String(centsToDollars(it.amount)), date: it.date, paidBy: it.paidBy,
      mode: isEven ? "equal" : "amounts",
      with: Object.fromEntries([...people, ...shares.map((s) => s.person)].map((p) => [p, shares.some((s) => s.person === p)])),
      amounts: Object.fromEntries(shares.map((s) => [s.person, String(centsToDollars(s.amount))])),
      pcts: {}, occurrenceId: it.occurrenceId || "", note: it.note || "",
    });
  };
  const formPeople = form ? [...new Set([...people, ...Object.keys(form.with || {}), form.paidBy].filter(Boolean))] : [];
  const formShares = () => {
    const amount = dollarsToCents(form.amount || "0");
    const chosen = formPeople.filter((p) => form.with[p]);
    if (form.mode === "equal") return equalShares(amount, chosen);
    if (form.mode === "percent") return percentShares(amount, Object.fromEntries(chosen.map((p) => [p, Number(form.pcts[p]) || 0])));
    return chosen.map((p) => ({ person: p, amount: dollarsToCents(form.amounts[p] || "0") })).filter((s) => s.amount > 0);
  };
  const saveForm = () => {
    const item = {
      id: form.id || genId(), kind: "expense" as const, date: form.date, desc: form.desc.trim() || "Shared cost",
      amount: dollarsToCents(form.amount || "0"), paidBy: form.paidBy.trim(), shares: formShares(),
      ...(form.occurrenceId ? { occurrenceId: form.occurrenceId } : {}), note: form.note.trim(),
    };
    const why = validateItem(item);
    if (why) { setErr(why); return; }
    setSharedItems((p) => {
      const list = Array.isArray(p) ? p : [];
      return list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];
    });
    logActivity("shared", `${form.id ? "Edited" : "Added"} the shared cost ${item.desc} (${fmt(item.amount)}, paid by ${item.paidBy})`);
    setForm(null);
    toast("Shared cost saved.");
  };
  const fillFrom = (evId) => {
    const ev = recent.find((x) => x.id === evId);
    if (!ev) return;
    const d = ev.date;
    setForm((f) => ({ ...f, desc: ev.desc, amount: String(centsToDollars(ev.amount)), occurrenceId: ev.id,
      date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }));
  };
  const addPerson = () => {
    const n = newPerson.trim();
    if (!n) return;
    setForm((f) => ({ ...f, with: { ...f.with, [n]: true } }));
    setNewPerson("");
  };

  // ── Settle up / remove ───────────────────────────────────────────────────────
  const [settle, setSettle] = useState(null);
  const saveSettle = () => {
    const amt = dollarsToCents(settle.amount || "0");
    const it = settlement(genId(), settle.from, settle.to, amt, settle.date);
    const why = validateItem(it);
    if (why) { setErr(why); return; }
    setSharedItems((p) => [...(Array.isArray(p) ? p : []), it]);
    logActivity("shared", `${settle.from} settled ${fmt(amt)} with ${settle.to}`);
    setSettle(null);
    toast(`Recorded: ${settle.from} paid ${settle.to} ${fmt(amt)}.`);
  };
  const [confirmRemove, setConfirmRemove] = useState(null);
  const remove = (it) => {
    const prev = sharedItems;
    setSharedItems((p) => p.filter((x) => x.id !== it.id));
    logActivity("shared", `Removed ${it.kind === "settle" ? "the settlement" : "the shared cost"} ${it.desc}`);
    pushUndo(`${it.kind === "settle" ? "Settlement" : "Shared cost"} removed`, () => setSharedItems(prev));
  };

  const csv = () => downloadCSV("CashFlow_Shared.csv",
    items.map((it) => [it.date, it.kind === "settle" ? "Settlement" : "Shared cost", it.desc, it.paidBy, centsToDollars(it.amount),
      (it.shares || []).map((s) => `${s.person} ${centsToDollars(s.amount)}`).join("; ")]),
    ["Date", "Kind", "Description", "Paid by", "Amount", "Split"]);

  const owesCard = <Card className="mb-20">
    <div className="cf-row-between shared-head">
      <SectionTitle className="mb-0" help="Costs one person paid and split with others, and the payments that square them up. Who owes whom is simplified to the fewest payments: if Sam owes Dev and Dev owes Alex, Sam can pay Alex directly.">
        Who owes whom
      </SectionTitle>
      {items.length > 0 && <ExportBar onCSV={csv} onPrint={() => printView("CashFlow Shared costs")} />}
    </div>
    {pay.length === 0
      ? <div className="shared-square">{items.length ? "Everyone's square." : "Nothing shared yet. Add a cost one person paid for several — groceries, a trip, the internet bill — and this keeps track of who owes whom."}</div>
      : <div className="shared-owes">
        {pay.map((p) => <div key={p.from + ">" + p.to} className="shared-owe-row">
          <div className="shared-owe-text"><b>{p.from}</b>{" owes "}<b>{p.to}</b></div>
          <div className="shared-owe-amt">{fmt(p.amount)}</div>
          {canWrite && <button className="cf-btn cf-btn--secondary cf-btn--compact" onClick={() => { setErr(""); setSettle({ from: p.from, to: p.to, amount: String(centsToDollars(p.amount)), date: todayStr() }); }}
            aria-label={`Settle up: ${p.from} pays ${p.to}`}>Settle up</button>}
        </div>)}
      </div>}
    {bal.length > 0 && <div className="shared-people">
      {bal.map((b) => <div key={b.person} className="shared-person">
        <div className="shared-person-name">{b.person}</div>
        <div className="hint">{`Paid ${fmt(b.paid)} · share ${fmt(b.share)}`}</div>
        <div className="shared-person-net" data-tone={b.net > 0 ? "good" : b.net < 0 ? "bad" : ""}>
          {b.net > 0 ? `is owed ${fmt(b.net)}` : b.net < 0 ? `owes ${fmt(-b.net)}` : "square"}
        </div>
      </div>)}
    </div>}
  </Card>;

  const listCard = <Card className="mb-20">
    <div className="cf-row-between shared-head">
      <SectionTitle className="mb-0">Shared costs</SectionTitle>
      {canWrite && <button className="cf-btn cf-btn--primary cf-btn--md cf-btn--nowrap" onClick={() => openForm(null)}>+ Add shared cost</button>}
    </div>
    {items.length === 0 ? <div className="hint mt-12">None yet.</div>
      : <div className="shared-list">
        {items.map((it) => <div key={it.id} className="shared-row" data-kind={it.kind}>
          <div className="shared-row-main">
            <div className="shared-row-desc">{it.desc}</div>
            <div className="hint">
              {humanShortDate(it.date)}
              {it.kind === "settle" ? " · settlement" : ` · ${it.paidBy} paid · ${(it.shares || []).map((s) => `${s.person} ${fmt(s.amount)}`).join(", ")}`}
              {it.note ? " · " + it.note : ""}
            </div>
          </div>
          <div className="shared-row-amt">{fmt(it.amount)}</div>
          {canWrite && <div className="shared-row-btns">
            {it.kind !== "settle" && <button className="link-btn-sm" onClick={() => openForm(it)} aria-label={`Edit ${it.desc}`}>Edit</button>}
            <button className="link-btn-sm" onClick={() => setConfirmRemove(it)} aria-label={`Remove ${it.desc}`}>Remove</button>
          </div>}
        </div>)}
      </div>}
  </Card>;

  const preview = form ? formShares() : [];
  const previewSum = preview.reduce((s, x) => s + x.amount, 0);
  const formAmount = form ? dollarsToCents(form.amount || "0") : 0;
  const formModal = form && <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Shared cost">
    <div className="modal-card oem-card" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") setForm(null); }}>
      <SheetHandle onDismiss={() => setForm(null)} />
      <SectionTitle>{form.id ? "Edit shared cost" : "Add shared cost"}</SectionTitle>
      {!form.id && recent.length > 0 && <div className="mb-12">
        <label className="field-label" htmlFor="sh-from">Start from a budget payment</label>
        <select id="sh-from" className="field-input" value={form.occurrenceId} onChange={(e) => fillFrom(e.target.value)}>
          <option value="">—</option>
          {recent.map((ev) => <option key={ev.id} value={ev.id}>{`${ev.desc} · ${humanShortDate(`${ev.date.getFullYear()}-${String(ev.date.getMonth() + 1).padStart(2, "0")}-${String(ev.date.getDate()).padStart(2, "0")}`)} · ${fmt(ev.amount)}`}</option>)}
        </select>
      </div>}
      <label className="field-label" htmlFor="sh-desc">What for</label>
      <input maxLength={NAME_MAX} id="sh-desc" className="field-input" placeholder="e.g. Groceries" autoFocus={autoFocusOnDesktop()} value={form.desc}
        onChange={(e) => setForm((f) => ({ ...f, desc: e.target.value }))} />
      <div className="grid-2-12 mt-12">
        <div>
          <label className="field-label" htmlFor="sh-amount">Amount</label>
          <MoneyInput id="sh-amount" className="field-input" placeholder="0" value={form.amount} onChange={(v) => setForm((f) => ({ ...f, amount: v }))} />
        </div>
        <div>
          <label className="field-label" htmlFor="sh-date">Date</label>
          <DateField id="sh-date" className="field-input" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} />
        </div>
      </div>
      <div className="mt-12">
        <label className="field-label" htmlFor="sh-paid">Paid by</label>
        <input maxLength={NAME_MAX} id="sh-paid" className="field-input" list="sh-people" placeholder="Name" value={form.paidBy}
          onChange={(e) => setForm((f) => ({ ...f, paidBy: e.target.value }))} />
        <datalist id="sh-people">{formPeople.map((p) => <option key={p} value={p} />)}</datalist>
      </div>
      <div className="mt-12">
        <div className="cf-row-between">
          <span className="field-label">Split</span>
          <div className="shared-modes" role="radiogroup" aria-label="How to split">
            {MODES.map(([id, label]) => <button key={id} role="radio" aria-checked={form.mode === id} className="shared-mode" data-active={form.mode === id}
              onClick={() => setForm((f) => ({ ...f, mode: id }))}>{label}</button>)}
          </div>
        </div>
        <div className="shared-split">
          {formPeople.map((p) => {
            const share = preview.find((s) => s.person === p);
            return <div key={p} className="shared-split-row">
              <label className="shared-split-who">
                <input type="checkbox" checked={!!form.with[p]} onChange={(e) => setForm((f) => ({ ...f, with: { ...f.with, [p]: e.target.checked } }))} />
                <span>{p}</span>
              </label>
              {form.mode === "amounts" && form.with[p] && <MoneyInput className="field-input shared-split-input" aria-label={`Share for ${p}`} placeholder="0"
                value={form.amounts[p] || ""} onChange={(v) => setForm((f) => ({ ...f, amounts: { ...f.amounts, [p]: v } }))} />}
              {form.mode === "percent" && form.with[p] && <input maxLength={8} className="field-input shared-split-input" inputMode="decimal" aria-label={`Percent for ${p}`} placeholder="%"
                value={form.pcts[p] || ""} onChange={(e) => setForm((f) => ({ ...f, pcts: { ...f.pcts, [p]: e.target.value.replace(/[^\d.]/g, "") } }))} />}
              <span className="shared-split-amt">{share ? fmt(share.amount) : ""}</span>
            </div>;
          })}
          <div className="shared-split-add">
            <input maxLength={NAME_MAX} className="field-input" placeholder="Add someone" aria-label="Add someone to the split" value={newPerson}
              onChange={(e) => setNewPerson(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addPerson(); } }} />
            <button className="cf-btn cf-btn--secondary cf-btn--compact" onClick={addPerson} disabled={!newPerson.trim()}>Add</button>
          </div>
          {formAmount > 0 && form.mode !== "equal" && previewSum !== formAmount && <div className="hint" data-tone="warn">
            {`${fmt(previewSum)} of ${fmt(formAmount)} assigned${previewSum < formAmount ? ` — ${fmt(formAmount - previewSum)} to go` : ""}.`}
          </div>}
        </div>
      </div>
      <div className="mt-12">
        <label className="field-label" htmlFor="sh-note">Note</label>
        <input maxLength={NOTES_MAX} id="sh-note" className="field-input" placeholder="optional" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
      </div>
      {err && <div className="form-err-text mt-8" role="alert">{err}</div>}
      <div className="cf-row cf-gap-8 mt-16 justify-end">
        <button className="cf-btn cf-btn--secondary" onClick={() => setForm(null)}>Cancel</button>
        <button className="cf-btn cf-btn--primary" onClick={saveForm}>Save</button>
      </div>
    </div>
  </div>;

  const settleModal = settle && <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Settle up">
    <div className="modal-card modal-card-360" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") setSettle(null); }}>
      <SheetHandle onDismiss={() => setSettle(null)} />
      <div className="fundform-title">Settle up</div>
      <div className="fundform-subtitle">{`${settle.from} pays ${settle.to}`}</div>
      <div className="grid-2-12">
        <div>
          <label className="field-label" htmlFor="st-amount">Amount</label>
          <MoneyInput id="st-amount" className="field-input" value={settle.amount} onChange={(v) => setSettle((s) => ({ ...s, amount: v }))} />
        </div>
        <div>
          <label className="field-label" htmlFor="st-date">Date</label>
          <DateField id="st-date" className="field-input" value={settle.date} onChange={(e) => setSettle((s) => ({ ...s, date: e.target.value }))} />
        </div>
      </div>
      {err && <div className="form-err-text mt-8" role="alert">{err}</div>}
      <div className="modal-btn-row-18">
        <button className="cf-btn cf-btn--secondary" onClick={() => setSettle(null)}>Cancel</button>
        <button className="cf-btn cf-btn--primary fw-700 btn-pad-24" onClick={saveSettle}>Record payment</button>
      </div>
    </div>
  </div>;

  return <>
    {owesCard}
    {listCard}
    {formModal}
    {settleModal}
    {confirmRemove && <ConfirmDialog
      title={confirmRemove.kind === "settle" ? "Remove this settlement?" : "Remove this shared cost?"}
      message={`"${confirmRemove.desc}" (${fmt(confirmRemove.amount)}) will be removed, and who owes whom worked out again.`}
      confirmLabel="Remove"
      onConfirm={() => { remove(confirmRemove); setConfirmRemove(null); }}
      onCancel={() => setConfirmRemove(null)}
    />}
  </>;
}
