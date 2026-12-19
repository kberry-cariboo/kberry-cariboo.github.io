// A date field in the household's own format (review §2.5): see
// src/lib/date-field.ts for why it is not the browser's <input type="date">.
// A drop-in for it: `value` is ISO, and onChange gets an event-shaped
// { target: { value } } with ISO (or "" when cleared), so callers that read
// e.target.value need no change. The calendar button opens the browser's own
// picker, which is still the quickest way to choose a day by eye.
import { useEffect, useRef, useState } from "../lib/runtime.js";
import { _money } from "../lib/format.js";
import { autoSeparate, datePattern, formatDateField, parseDateField } from "../lib/date-field.js";
import { Icon } from "./icon.js";
import { DATE_MAX, DATE_MIN, checkDate } from "../lib/validate.js";

export interface DateFieldProps {
  value: string;
  onChange?: (e: { target: { value: string } }) => void;
  id?: string;
  className?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-describedby"?: string;
  autoFocus?: boolean;
  // Shown when the field is empty and not being typed in ("Any date" on a
  // filter). While typing, the locale's pattern shows instead, as the hint.
  placeholder?: string;
}

// How a person reads a date: "Tue, Sep 22, 2026". The numeric form is only
// for typing, so the field swaps to it on focus and back on blur.
export function friendlyDate(iso: string, locale: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return "";
  try {
    return new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric", year: "numeric" })
      .format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  } catch (e) {
    return iso;
  }
}

export function DateField({ value, onChange, id, className = "field-input", min, max, disabled, autoFocus, placeholder, ...aria }: DateFieldProps) {
  const locale = _money.locale;
  const pat = datePattern(locale);
  // Two date fields side by side (a From and a To) must not give their
  // buttons one name; the field's own aria-label, when it has one, tells
  // them apart.
  const pickerName = aria["aria-label"] ? `Open calendar for ${aria["aria-label"]}` : "Open calendar";
  const [text, setText] = useState(() => formatDateField(value, locale));
  const [editing, setEditing] = useState(false);
  // A message when what was typed can't be used: not a date, or outside the
  // field's range. It used to be a tooltip only, while the field went on
  // holding its previous date, so the form saved a date the box didn't show.
  const [bad, setBad] = useState("");
  const lo = min && min > DATE_MIN ? min : DATE_MIN;
  const hi = max && max < DATE_MAX ? max : DATE_MAX;
  const inRange = (iso: string) => checkDate(iso, { label: "The date", min: lo, max: hi });
  const errId = (id || "date") + "-err";
  const nativeRef = useRef<HTMLInputElement | null>(null);
  // Follow the value when it changes from outside — but not mid-typing, where
  // the partial text is the user's.
  // Except while an unusable date is on screen with its message: the field
  // has let go of its value (""), and that must not wipe what was typed.
  useEffect(() => {
    if (editing || (!value && bad)) return;
    setText(formatDateField(value, locale));
    setBad("");
  }, [value, locale, editing]);
  const emit = (iso: string) => { if (onChange && iso !== value) onChange({ target: { value: iso } }); };
  const onText = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = e.target;
    const t = autoSeparate(text, el.value, locale, el.selectionStart === el.value.length);
    setText(t);
    setBad("");
    if (!t.trim()) { emit(""); return; }
    const iso = parseDateField(t, locale);
    if (iso && inRange(iso).ok) emit(iso);
  };
  const onBlur = () => {
    setEditing(false);
    if (!text.trim()) return;
    const iso = parseDateField(text, locale);
    const chk = iso ? inRange(iso) : null;
    if (iso && chk && chk.ok) { setText(formatDateField(iso, locale)); setBad(""); return; }
    // Unusable: say why at the field, and let go of the old date so the form
    // can't save something other than what is on screen.
    setBad(iso && chk ? chk.error || "" : `Type a date as ${pat.placeholder}.`);
    emit("");
  };
  const openPicker = () => {
    const n = nativeRef.current;
    if (!n) return;
    n.value = value || "";
    try {
      if (typeof n.showPicker === "function") { n.showPicker(); return; }
    } catch (err) { /* not allowed here; fall through */ }
    n.focus();
    n.click();
  };
  const friendly = friendlyDate(value, locale);
  const showFriendly = !editing && !bad && !!friendly && text === formatDateField(value, locale);
  return <><span className={"date-field" + (disabled ? " date-field--disabled" : "") + (showFriendly ? " date-field--friendly" : "")}>
    <input
      {...aria}
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      autoFocus={autoFocus}
      className={className + " date-field-input"}
      placeholder={editing ? pat.placeholder : (placeholder || pat.placeholder)}
      value={text}
      disabled={disabled}
      aria-invalid={!!bad || undefined}
      aria-describedby={[aria["aria-describedby"], bad ? errId : ""].filter(Boolean).join(" ") || undefined}
      onFocus={() => setEditing(true)}
      onChange={onText}
      onBlur={onBlur}
      onKeyDown={(e) => { if (e.key === "ArrowDown" && e.altKey) { e.preventDefault(); openPicker(); } }}
    />
    {// The readable form sits over the typed one until the field is
    // focused. An overlay rather than a swapped value: changing the value on
    // focus raced with typing that starts at once (a paste, autofill) and
    // left the new text appended to the old.
    showFriendly && <span className="date-field-display" aria-hidden="true">{friendly}</span>}
    <button type="button" className="date-field-btn" aria-label={pickerName} title={pickerName} disabled={disabled} onClick={openPicker}>
      <Icon name="calendar" size={16} />
    </button>
    <input
      ref={nativeRef}
      type="date"
      className="date-field-native"
      tabIndex={-1}
      aria-hidden="true"
      // Named, so a <label> wrapping the field names the text box, not this.
      aria-label={pickerName + " picker"}
      min={lo}
      max={hi}
      defaultValue={value || ""}
      onChange={(e) => { const iso = e.target.value; setText(formatDateField(iso, locale)); setBad(""); emit(iso); }}
    />
  </span>
  {bad && <span id={errId} className="field-error-text date-field-err" role="alert">{bad}</span>}
  </>;
}
