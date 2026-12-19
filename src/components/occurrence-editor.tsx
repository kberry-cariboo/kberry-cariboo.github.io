// Editing one date of a repeating entry.
import { useContext, useEffect, useState } from "../lib/runtime.js";
import { daysInMonth, depositShiftNote } from "../lib/dates.js";
import { FieldLabel, HelpTip, SheetHandle } from "./primitives.js";
import { centsToDollars } from "../lib/migrate.js";
import { MONEY_INPUT_MAX, NAME_MAX, NOTES_MAX, checkMoney, checkText } from "../lib/validate.js";
import { memberName } from "../lib/format.js";
import { autoFocusOnDesktop, compressReceiptImage, HouseholdContext, MONTHS } from "../lib/app-data.js";
import { aiCanRun, aiErrorMessage, aiExtractReceipt } from "../lib/ai.js";
import { DateField } from "./date-field.js";
import { Icon } from "./icon.js";
import { ReceiptLightbox } from "./modals.js";
  export interface OccurrenceEditModalProps {
    ev: any;
    orig: any;
    onSave: (...args: any[]) => any;
    onCancel: (...args: any[]) => any;
    onReset: (...args: any[]) => any;
    onDelete?: (...args: any[]) => any;
    onEditEntry?: any;
    onSkip?: any;
    apiKey?: string;
    isOffline?: boolean;
    categories?: string[];
  }
  export function OccurrenceEditModal({ ev, orig, onSave, onCancel, onReset, onDelete, onEditEntry = null, onSkip = null, apiKey = "", isOffline = false, categories = [] }: OccurrenceEditModalProps) {
    const [desc, setDesc] = useState(ev.desc || (orig.desc || ""));
    const plannedCents = ev.plannedAmount !== void 0 ? ev.plannedAmount : ev.amount;
    const [amount, setAmount] = useState(centsToDollars(plannedCents).toFixed(2));
    const [actualAmount, setActualAmount] = useState(
      ev.actualAmount !== void 0 ? centsToDollars(ev.actualAmount).toFixed(2) : ev.plannedAmount !== void 0 && ev.amount !== ev.plannedAmount ? centsToDollars(ev.amount).toFixed(2) : ""
    );
    const [actualErr, setActualErr] = useState("");
    const [day, setDay] = useState(String(ev.day));
    const [month, setMonth] = useState(String(ev.month));
    const evYear = ev.date ? ev.date.getFullYear() : (new Date()).getFullYear();
    const monthNum = parseInt(month, 10);
    const maxDay = daysInMonth(isNaN(monthNum) ? ev.month : monthNum, evYear);
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const occIso = `${evYear}-${pad2((isNaN(monthNum) ? ev.month : monthNum) + 1)}-${pad2(parseInt(day, 10) || ev.day)}`;
    const [notes, setNotes] = useState(ev.notes || (orig.notes || ""));
    const [attachment, setAttachment] = useState(ev.attachment || null);
    const [err, setErr] = useState("");
    const [dayErr, setDayErr] = useState("");
    const [descErr, setDescErr] = useState("");
    const [notesErr, setNotesErr] = useState("");
    const [paidOpen, setPaidOpen] = useState(() => actualAmount !== "");
    // Who last edited this occurrence, in a household of more than one. This
    // is the question a shared budget actually generates — "who moved the rent
    // to the 3rd?" — and the override has carried a timestamp all along with
    // nothing beside it saying whose.
    const { members: hhMembers, sessionUser: hhUser } = useContext(HouseholdContext);
    const editedBy = memberName(ev._by, hhMembers, { selfId: hhUser ? hhUser.id : undefined });
    const attachFile = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      compressReceiptImage(file, (b64: string | null) => {
        if (b64) setAttachment(b64);
      });
      e.target.value = "";
    };
    const [lightbox, setLightbox] = useState(false);
    const [scanBusy, setScanBusy] = useState(false);
    const [scanErr, setScanErr] = useState("");
    const [scanNote, setScanNote] = useState("");
    // Reads the attached photo and fills the form in from it. Nothing is
    // saved: the extracted values land in the same fields the user was already
    // editing, so a misread costs a correction rather than a bad entry.
    const readReceipt = async () => {
      setScanBusy(true);
      setScanErr("");
      setScanNote("");
      try {
        const got = await aiExtractReceipt({ dataUrl: attachment, categories, apiKey });
        const filled: string[] = [];
        if (got.merchant && got.merchant.trim()) {
          setDesc(got.merchant.trim());
          filled.push("name");
        }
        if (Number.isFinite(got.total) && got.total > 0) {
          setAmount(got.total.toFixed(2));
          filled.push("amount");
        }
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(got.date || "");
        if (m) {
          const mo = parseInt(m[2], 10) - 1;
          const dy = parseInt(m[3], 10);
          // The occurrence is pinned to its own year — a receipt dated in a
          // different one is almost certainly a misread, and silently moving
          // the occurrence would be worse than leaving the date alone.
          if (parseInt(m[1], 10) === evYear && mo >= 0 && mo <= 11 && dy >= 1 && dy <= daysInMonth(mo, evYear)) {
            setMonth(String(mo));
            setDay(String(dy));
            filled.push("date");
          }
        }
        setScanNote(filled.length ? `Filled in ${filled.join(", ")} from the receipt — check before saving.` : "Couldn't make out any usable fields on that receipt.");
      } catch (e) {
        setScanErr(aiErrorMessage(e));
      } finally {
        setScanBusy(false);
      }
    };
    const inpCls = (isErr: unknown) => "field-input" + (isErr ? " field-error" : "");
    const lblCls = "field-label";
    const save = () => {
      // The shared rules (lib/validate.ts). $0.00 is allowed here: a date
      // that costs nothing this once is a real edit.
      const name = checkText(desc, { label: "Name", max: NAME_MAX });
      const sched = checkMoney(amount, { label: "Amount", allowZero: true });
      const paid = checkMoney(actualAmount, { label: "Amount paid", allowZero: true, required: false });
      const note = checkText(notes, { label: "Notes", required: false, max: NOTES_MAX });
      setDescErr(name.ok ? "" : name.error);
      setErr(sched.ok ? "" : sched.error);
      setActualErr(paid.ok ? "" : paid.error + " Or leave it blank.");
      setNotesErr(note.ok ? "" : note.error);
      if (!name.ok || !sched.ok || !paid.ok || !note.ok) return;
      const rawActual = paid.value;
      if (dayErr) return;
      const a = sched.value as number;
      const dNum = parseInt(day, 10);
      if (isNaN(dNum) || dNum < 1 || dNum > maxDay) {
        setDayErr(`Enter a day between 1 and ${maxDay}.`);
        return;
      }
      setErr("");
      setDayErr("");
      setActualErr("");
      onSave({
        desc: name.value,
        amount: a,
        month: isNaN(monthNum) ? ev.month : monthNum,
        day: dNum,
        notes: note.value,
        attachment,
        actualAmount: rawActual === null ? void 0 : rawActual
      });
    };
    useEffect(() => {
      const h = (e: KeyboardEvent) => {
        if (e.key === "Escape") onCancel();
      };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }, [onCancel]);
    return <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Edit occurrence">
      <div className="modal-card oem-card" onClick={(e) => e.stopPropagation()}>
        <SheetHandle onDismiss={onCancel} />
        <div className="oem-header-row">
          <div className="oem-title">
            {"Edit \u2014 "}
            {MONTHS[ev.month]}
            {" "}
            {ev.day}
            {ev.depositShifted && <HelpTip
              icon="↤"
              variant="mark"
              label="Deposit date"
              text={depositShiftNote(ev)}
            />}
          </div>
          <button onClick={onCancel} aria-label="Close" className="cf-close-x">✕</button>
        </div>
        {editedBy && editedBy !== "you" && <div className="oem-editedby">
          {"Last edited by "}
          {editedBy}
          {ev._savedAt ? ` on ${new Date(ev._savedAt).toLocaleDateString()}` : ""}
        </div>}
        <div className="oem-hint">
          Changes apply to this date only.
          {orig.repeats && onEditEntry && <>
            {" "}
            <button type="button" onClick={onEditEntry} className="ai-settings-link">
              Edit the recurring entry instead →
            </button>
          </>}
        </div>
        <div className="cf-col cf-gap-14">
          <div>
            <label className={lblCls} htmlFor="oem-desc">Name</label>
            <input maxLength={NAME_MAX}
              id="oem-desc"
              autoFocus={autoFocusOnDesktop()}
              className={inpCls(!!descErr)}
              aria-invalid={!!descErr || undefined}
              value={desc}
              onChange={(e) => {
              setDesc(e.target.value);
              setDescErr("");
            }}
              onKeyDown={(e) => {
              if (e.key === "Enter") save();
            }}
            />
            {descErr && <div className="field-error-text">{descErr}</div>}
          </div>
          <div>
            <label className={lblCls} htmlFor="oem-amount">
              Amount scheduled
              <span className="required-mark">*</span>
            </label>
            <input
              id="oem-amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              max={MONEY_INPUT_MAX}
              aria-invalid={!!err || undefined}
              className={inpCls(!!err)}
              value={amount}
              onChange={(e) => {
              setAmount(e.target.value);
              setErr("");
            }}
              onKeyDown={(e) => {
              if (e.key === "Enter") save();
            }}
            />
            {err && <div className="field-error-text">{err}</div>}
          </div>
          {// Most dates are paid as scheduled, so the second amount waits
          // behind a question until it is needed (or already has a value).
          !paidOpen ? <div>
            <button type="button" className="ai-settings-link" onClick={() => setPaidOpen(true)}>
              Paid a different amount?
            </button>
          </div> : <div>
            <FieldLabel
              className={lblCls}
              htmlFor="oem-actual-amount"
              helpLabel="Amount paid"
              help="Leave blank if you paid the scheduled amount. Filling it in records what actually left the account — the running balance and Budget vs Actual follow it, while the scheduled amount above stays as planned for every other date."
            >
              Amount paid
            </FieldLabel>
            <input
              id="oem-actual-amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              max={MONEY_INPUT_MAX}
              aria-invalid={!!actualErr || undefined}
              placeholder={`Same as scheduled ($${amount || "0.00"})`}
              className={inpCls(!!actualErr)}
              value={actualAmount}
              onChange={(e) => {
              setActualAmount(e.target.value);
              setActualErr("");
            }}
              onKeyDown={(e) => {
              if (e.key === "Enter") save();
            }}
            />
            {actualErr && <div className="field-error-text">{actualErr}</div>}
          </div>}
          <div>
            <FieldLabel
              className={lblCls}
              htmlFor="oem-date"
              helpLabel="Date"
              help={`Any day in ${evYear}. Changing it moves this one occurrence and nothing else — the same as dragging the row to a new date in the list.`}
            >
              Date
              <span className="required-mark">*</span>
            </FieldLabel>
            <DateField
              id="oem-date"
              className={inpCls(!!dayErr)}
              value={occIso}
              min={`${evYear}-01-01`}
              max={`${evYear}-12-31`}
              onChange={(e) => {
                const iso = e.target.value;
                const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
                if (!mm) return;
                if (Number(mm[1]) !== evYear) {
                  setDayErr(`Pick a date in ${evYear}. To move it to another year, edit the recurring entry.`);
                  return;
                }
                setMonth(String(Number(mm[2]) - 1));
                setDay(String(Number(mm[3])));
                setDayErr("");
              }}
            />
            {dayErr ? <div className="field-error-text">{dayErr}</div> : monthNum !== ev.month ? (
          // Kept inline rather than moved into the help tip: it is the
          // consequence of the change the user just made, and has to be seen
          // without going looking for it.
          <div className="field-hint-text">
            {`Moves this occurrence to ${MONTHS[isNaN(monthNum) ? ev.month : monthNum]}`}
          </div>
        ) : null}
          </div>
          <div>
            <label className={lblCls} htmlFor="oem-notes">Notes</label>
            <input maxLength={NOTES_MAX}
              id="oem-notes"
              className={inpCls(!!notesErr)}
              value={notes}
              aria-invalid={!!notesErr || undefined}
              onChange={(e) => {
              setNotes(e.target.value);
              setNotesErr("");
            }}
              onKeyDown={(e) => {
              if (e.key === "Enter") save();
            }}
            />
            {notesErr && <div className="field-error-text">{notesErr}</div>}
          </div>
          <div>
            <label className={lblCls}>Receipt / Photo</label>
            {attachment ? <div className="cf-row cf-gap-12 cf-wrap">
              <img
                src={attachment}
                alt="attachment"
                className="oem-attach-img"
                onClick={() => setLightbox(true)}
              />
              <div className="cf-row cf-gap-8 cf-wrap">
                <button
                  type="button"
                  onClick={readReceipt}
                  disabled={scanBusy || isOffline || !aiCanRun(apiKey)}
                  title={isOffline ? "You're offline — reading a receipt needs a connection." : !aiCanRun(apiKey) ? "AI is off. Add your own Anthropic API key in Settings → AI key, or ask whoever set up CashFlow to turn on shared AI." : void 0}
                  className="cf-btn cf-btn--secondary cf-btn--tiny"
                >
                  {scanBusy ? "Reading…" : "✦ Read receipt"}
                </button>
                <button type="button" onClick={() => setAttachment(null)} className="oem-remove-btn">
                  Remove
                </button>
              </div>
              {(scanErr || scanNote) && <div
                className={(scanErr ? "field-error-text" : "field-hint-text") + " basis-full"}
              >
                {scanErr || scanNote}
              </div>}
              {lightbox && <ReceiptLightbox src={attachment} onClose={() => setLightbox(false)} />}
            </div> : <div
          className="cf-row cf-gap-8 cf-wrap"
        >
          <label className="attach-camera attach-label">
            <Icon name="camera" size={14} />
            Take photo
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={attachFile}
              className="hidden"
            />
          </label>
          <label className="attach-label">
            <Icon name="paperclip" size={14} />
            From gallery
            <input
              type="file"
              accept="image/*"
              onChange={attachFile}
              className="hidden"
            />
          </label>
        </div>}
          </div>
        </div>
        {// The actions on this one date sit in their own row above the
        // footer. Sharing the footer with Cancel and Save wrapped it onto two
        // rows on a phone, which left Save alone on the second.
        (onSkip || onDelete || ev.isOverride) && <div className="oem-more-row" role="group" aria-label="This date">
          {onSkip && <button
            onClick={onSkip}
            className="cf-btn cf-btn--secondary"
            title="Remove just this date — the recurring entry keeps going"
          >
            ⏭ Skip this date
          </button>}
          {ev.isOverride && <button onClick={onReset} className="oem-reset-btn">
            ↺ Reset entry
          </button>}
          {onDelete && <button onClick={onDelete} className="cf-btn cf-btn--danger">
            Delete…
          </button>}
        </div>}
        <div className="oem-footer-row">
          <button onClick={onCancel} className="cf-btn cf-btn--secondary">Cancel</button>
          <button onClick={save} className="cf-btn cf-btn--primary oem-save-btn">Save</button>
        </div>
      </div>
    </div>;
  }
