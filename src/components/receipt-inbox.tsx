// The receipt inbox (review §4.11): receipts shared to the app, or added here,
// waiting to be filed. Each one is read (by AI when it is set up, by hand
// otherwise), then either attached to the unpaid bill it pays — which marks
// that bill paid at the receipt's amount — or added as a new one-time expense.
// The matching and storage are src/lib/receipt-inbox.ts.
import { NAME_MAX } from "../lib/validate.js";
import { genId, useContext, useEffect, useMemo, useRef, useState } from "../lib/runtime.js";
import { centsToDollars, dollarsToCents } from "../lib/migrate.js";
import { humanShortDate, todayStr } from "../lib/dates.js";
import { fmt } from "../lib/format.js";
import { HouseholdContext, compressReceiptImage } from "../lib/app-data.js";
import { aiCanRun, aiErrorMessage, aiExtractReceipt } from "../lib/ai.js";
import { Card, SectionTitle, SheetHandle } from "./primitives.js";
import { MoneyInput } from "./money-input.js";
import { toast } from "../lib/toast.js";
import {
  applyRead, draftEntry, inboxAll, inboxDelete, inboxEvent, inboxPut, matchCandidates, occIdFor, takeSharedReceipts,
  type InboxItem,
} from "../lib/receipt-inbox.js";
import { DateField } from "./date-field.js";

export interface ReceiptInboxProps {
  showCard?: boolean;
  yearFlows: Record<number, any[]>;
  completed: Record<string, any>;
  setCompleted: (f: any) => void;
  setOverridesByYr: (f: any) => void;
  addEntry: (data: any) => any;
  setEntries: (f: any) => void;
  categories: string[];
  apiKey?: string;
  canWrite?: boolean;
  pushUndo?: (label: string, undo: () => void) => void;
}

const asIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const blobToDataUrl = (b: Blob) => new Promise<string | null>((resolve) => compressReceiptImage(b, (u) => resolve(u || null)));

export function ReceiptInbox({ showCard = false, yearFlows = {}, completed = {}, setCompleted, setOverridesByYr, addEntry, setEntries, categories = [], apiKey = "", canWrite = true, pushUndo = () => {} }: ReceiptInboxProps) {
  const { sessionUser, logActivity } = useContext(HouseholdContext);
  const [items, setItems] = useState<InboxItem[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement | null>(null);

  const add = async (blobs: Blob[], source: InboxItem["source"]) => {
    const added: InboxItem[] = [];
    for (const b of blobs) {
      const dataUrl = await blobToDataUrl(b);
      if (!dataUrl) continue;
      const item: InboxItem = { id: genId(), addedAt: new Date().toISOString(), dataUrl, source, date: todayStr() };
      await inboxPut(item);
      added.push(item);
    }
    if (added.length) setItems((prev) => [...prev, ...added]);
    return added.length;
  };

  // On load: what is already waiting, plus anything just shared to the app.
  useEffect(() => {
    let live = true;
    (async () => {
      const have = await inboxAll();
      if (!live) return;
      setItems(have);
      const shared = await takeSharedReceipts();
      const n = shared.length ? await add(shared, "share") : 0;
      let fromShare = false;
      try {
        const u = new URL(location.href);
        if (u.searchParams.has("receipts")) {
          fromShare = true;
          u.searchParams.delete("receipts");
          history.replaceState(history.state, "", u.pathname + u.search + u.hash);
        }
      } catch (e) { /* the address bar keeps the flag; harmless */ }
      if (live && (n || fromShare)) setOpen(true);
    })();
    const onOpen = () => setOpen(true);
    window.addEventListener(inboxEvent, onOpen);
    return () => { live = false; window.removeEventListener(inboxEvent, onOpen); };
  }, []);

  const update = (id: string, patch: Partial<InboxItem>) => {
    setItems((prev) => prev.map((it) => {
      if (it.id !== id) return it;
      const next = { ...it, ...patch };
      inboxPut(next);
      return next;
    }));
  };
  const drop = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
    inboxDelete(id);
  };
  const putBack = (item: InboxItem) => {
    inboxPut(item);
    setItems((prev) => (prev.some((p) => p.id === item.id) ? prev : [...prev, item]));
  };

  const read = async (item: InboxItem) => {
    setBusy((b) => ({ ...b, [item.id]: true }));
    setErrs((e) => ({ ...e, [item.id]: "" }));
    try {
      const got = await aiExtractReceipt({ dataUrl: item.dataUrl, categories, apiKey });
      const next = applyRead(item, got, categories);
      update(item.id, next);
    } catch (e) {
      setErrs((x) => ({ ...x, [item.id]: aiErrorMessage(e) }));
    } finally {
      setBusy((b) => ({ ...b, [item.id]: false }));
    }
  };

  const allFlows = useMemo(() => Object.values(yearFlows || {}).flat(), [yearFlows]);

  // Writes the receipt onto an occurrence and marks it paid. Returns an undo.
  const fileOnto = (year: number, occId: string, attachment: string, actualAmount?: number) => {
    let before: any;
    setOverridesByYr((prev) => {
      const yOvs = { ...(prev[year] || {}) };
      before = yOvs[occId];
      yOvs[occId] = {
        ...(before || {}), attachment,
        ...(actualAmount !== undefined ? { actualAmount } : {}),
        _savedAt: new Date().toISOString(), _by: sessionUser?.id || undefined,
      };
      return { ...prev, [year]: yOvs };
    });
    const wasPaid = !!(completed && completed[occId]);
    setCompleted((prev) => ({ ...prev, [occId]: true }));
    return () => {
      setOverridesByYr((prev) => {
        const yOvs = { ...(prev[year] || {}) };
        if (before === undefined) delete yOvs[occId]; else yOvs[occId] = before;
        return { ...prev, [year]: yOvs };
      });
      if (!wasPaid) setCompleted((prev) => { const n = { ...prev }; delete n[occId]; return n; });
    };
  };

  const fileMatch = (item: InboxItem, f: any) => {
    const planned = f.plannedAmount !== undefined ? f.plannedAmount : f.amount;
    const year = f.date.getFullYear();
    const undo = fileOnto(year, f.id, item.dataUrl, item.amount !== planned ? item.amount : undefined);
    drop(item.id);
    logActivity("receipt", `Filed a receipt on ${f.desc} (${humanShortDate(asIso(f.date))}) \u2014 ${fmt(item.amount)}`);
    toast(`${f.desc} marked paid, with the receipt attached.`, "success");
    pushUndo(`Receipt filed on ${f.desc}`, () => { undo(); putBack(item); });
  };

  const fileNew = (item: InboxItem) => {
    const draft = draftEntry(item, fallbackCat);
    if (!draft) return;
    const entry = addEntry(draft);
    if (!entry || !entry.id) return;
    const undo = fileOnto(new Date(item.date + "T12:00:00").getFullYear(), occIdFor(entry.id, item.date!), item.dataUrl);
    drop(item.id);
    logActivity("receipt", `Added ${draft.desc} from a receipt \u2014 ${fmt(item.amount)}`);
    toast(`${draft.desc} added as a one-time expense, with the receipt attached.`, "success");
    pushUndo(`${draft.desc} added from a receipt`, () => {
      undo();
      setEntries((prev) => prev.filter((e) => e.id !== entry.id));
      putBack(item);
    });
  };

  const discard = (item: InboxItem) => {
    drop(item.id);
    pushUndo("Receipt discarded", () => putBack(item));
  };

  const pick = (e) => {
    const files = Array.from((e.target.files || []) as FileList).filter((f) => /^image\//.test(f.type));
    e.target.value = "";
    if (files.length) add(files, "upload");
  };

  const canAi = aiCanRun(apiKey);
  // Where an expense lands when no category is picked: the first one that
  // isn't income.
  const fallbackCat = categories.find((c) => !/^income\b/i.test(c)) || categories[0] || "";
  const close = () => setOpen(false);

  const card = showCard && items.length > 0 && <Card className="mb-20 rin-card">
    <div className="rin-card-row">
      <div className="rin-card-text">
        <b>{items.length === 1 ? "1 receipt" : `${items.length} receipts`}</b>{" waiting in your inbox"}
      </div>
      <button className="cf-btn cf-btn--primary cf-btn--compact" onClick={() => setOpen(true)}>Open inbox</button>
    </div>
  </Card>;

  const dialog = open && <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Receipt inbox" onClick={close}>
    <div className="modal-card oem-card rin-dialog" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
      <SheetHandle onDismiss={close} />
      <div className="rin-head">
        <SectionTitle className="mb-0" help="Receipts waiting to be filed. Share a photo to CashFlow from your phone's gallery or camera (Android, with the app installed), or add photos here. Each one is attached to the bill it pays — which marks the bill paid at the receipt's amount — or added as a new one-time expense. They stay on this device until filed.">
          Receipt inbox
        </SectionTitle>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={pick} aria-label="Add receipt photos" />
        {canWrite && <button className="cf-btn cf-btn--secondary cf-btn--compact" onClick={() => fileRef.current && fileRef.current.click()}>Add photos</button>}
      </div>
      {!items.length && <p className="rin-empty">Nothing waiting. Share a receipt photo to CashFlow from your phone, or use Add photos.</p>}
      <div className="rin-list">
        {items.map((item) => {
          const matches = matchCandidates(allFlows, item, completed);
          const ready = item.amount! > 0 && !!item.date;
          return <div className="rin-item" key={item.id} data-testid="receipt-item">
            <img className="rin-thumb" src={item.dataUrl} alt="Receipt photo" />
            <div className="rin-body">
              <div className="rin-fields">
                <div className="rin-field rin-field--wide">
                  <label className="field-label" htmlFor={`rin-d-${item.id}`}>What</label>
                  <input maxLength={NAME_MAX} id={`rin-d-${item.id}`} className="field-input" placeholder="Store or payee" value={item.desc || ""}
                    onChange={(e) => update(item.id, { desc: e.target.value })} />
                </div>
                <div className="rin-field">
                  <label className="field-label" htmlFor={`rin-a-${item.id}`}>Amount</label>
                  <MoneyInput id={`rin-a-${item.id}`} className="field-input" placeholder="0"
                    value={item.amount ? String(centsToDollars(item.amount)) : ""}
                    onChange={(v) => update(item.id, { amount: v === "" ? undefined : dollarsToCents(v) })} />
                </div>
                <div className="rin-field">
                  <label className="field-label" htmlFor={`rin-t-${item.id}`}>Date</label>
                  <DateField id={`rin-t-${item.id}`} className="field-input" value={item.date || ""} max={todayStr()}
                    onChange={(e) => update(item.id, { date: e.target.value })} />
                </div>
                <div className="rin-field">
                  <label className="field-label" htmlFor={`rin-c-${item.id}`}>Category</label>
                  <select id={`rin-c-${item.id}`} className="field-input" value={item.category || ""} onChange={(e) => update(item.id, { category: e.target.value })}>
                    <option value="">{fallbackCat ? `— (${fallbackCat})` : "—"}</option>
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              {canAi && <button className="cf-btn cf-btn--secondary cf-btn--compact rin-read" disabled={!!busy[item.id]} onClick={() => read(item)}>
                {busy[item.id] ? "Reading\u2026" : item.read ? "Read again" : "Read receipt"}
              </button>}
              {errs[item.id] && <div className="form-err-text" role="alert">{errs[item.id]}</div>}
              {ready && <div className="rin-matches">
                <div className="rin-sub">{matches.length ? "Looks like" : "No unpaid bill near this amount and date."}</div>
                {matches.map((m) => <div className="rin-match" key={m.flow.id}>
                  <span className="rin-match-text">
                    <b>{m.flow.desc}</b>{` · ${humanShortDate(asIso(m.flow.date))} · ${fmt(m.flow.plannedAmount ?? m.flow.amount)}`}
                    {m.gap ? <span className="rin-match-gap">{` (${fmt(m.gap)} ${item.amount! > (m.flow.plannedAmount ?? m.flow.amount) ? "more" : "less"})`}</span> : null}
                  </span>
                  {canWrite && <button className="cf-btn cf-btn--primary cf-btn--compact" aria-label={`File on ${m.flow.desc}, ${humanShortDate(asIso(m.flow.date))}`} onClick={() => fileMatch(item, m.flow)}>File &amp; mark paid</button>}
                </div>)}
              </div>}
              <div className="rin-actions">
                {canWrite && <button className="cf-btn cf-btn--secondary cf-btn--compact" disabled={!ready} onClick={() => fileNew(item)}>Add as new expense</button>}
                {canWrite && <button className="cf-btn cf-btn--secondary cf-btn--compact rin-discard" onClick={() => discard(item)}>Discard</button>}
              </div>
              {!ready && <div className="hint">{canAi ? "Read the receipt, or type the amount and date, to file it." : "Type the amount and date to file it."}</div>}
            </div>
          </div>;
        })}
      </div>
      <div className="cf-row cf-gap-8 mt-16 justify-end">
        <button className="cf-btn cf-btn--secondary" onClick={close}>Done</button>
      </div>
    </div>
  </div>;

  return <>{card}{dialog}</>;
}
