// A date field in the household's own format (review §2.5): see
// src/lib/date-field.ts for why it is not the browser's <input type="date">.
// A drop-in for it: `value` is ISO, and onChange gets an event-shaped
// { target: { value } } with ISO (or "" when cleared), so callers that read
// e.target.value need no change. The calendar button opens the browser's own
// picker, which is still the quickest way to choose a day by eye.
import { useEffect, useRef, useState } from "../lib/runtime.js";
import { _money } from "../lib/format.js";
import { autoSeparate, datePattern, formatDateField, parseDateField } from "../lib/date-field.js";
import { Icon } from "./misc-ui.js";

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
}

export function DateField({ value, onChange, id, className = "field-input", min, max, disabled, autoFocus, ...aria }: DateFieldProps) {
  const locale = _money.locale;
  const pat = datePattern(locale);
  // Two date fields side by side (a From and a To) must not give their
  // buttons one name; the field's own aria-label, when it has one, tells
  // them apart.
  const pickerName = aria["aria-label"] ? `Open calendar for ${aria["aria-label"]}` : "Open calendar";
  const [text, setText] = useState(() => formatDateField(value, locale));
  const [editing, setEditing] = useState(false);
  const [bad, setBad] = useState(false);
  const nativeRef = useRef<HTMLInputElement | null>(null);
  // Follow the value when it changes from outside — but not mid-typing, where
  // the partial text is the user's.
  useEffect(() => {
    if (!editing) { setText(formatDateField(value, locale)); setBad(false); }
  }, [value, locale, editing]);
  const emit = (iso: string) => { if (onChange && iso !== value) onChange({ target: { value: iso } }); };
  const onText = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = e.target;
    const t = autoSeparate(text, el.value, locale, el.selectionStart === el.value.length);
    setText(t);
    setBad(false);
    if (!t.trim()) { emit(""); return; }
    const iso = parseDateField(t, locale);
    if (iso) emit(iso);
  };
  const onBlur = () => {
    setEditing(false);
    if (!text.trim()) return;
    const iso = parseDateField(text, locale);
    if (iso) { setText(formatDateField(iso, locale)); setBad(false); }
    else setBad(true);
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
  return <span className={"date-field" + (disabled ? " date-field--disabled" : "")}>
    <input
      {...aria}
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      autoFocus={autoFocus}
      className={className + " date-field-input"}
      placeholder={pat.placeholder}
      value={text}
      disabled={disabled}
      aria-invalid={bad || undefined}
      title={bad ? `Type a date as ${pat.placeholder}` : undefined}
      onFocus={() => setEditing(true)}
      onChange={onText}
      onBlur={onBlur}
      onKeyDown={(e) => { if (e.key === "ArrowDown" && e.altKey) { e.preventDefault(); openPicker(); } }}
    />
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
      min={min}
      max={max}
      defaultValue={value || ""}
      onChange={(e) => { const iso = e.target.value; setText(formatDateField(iso, locale)); setBad(false); emit(iso); }}
    />
  </span>;
}
