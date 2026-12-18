// The on-screen amount keypad (review §2.5). A phone's own decimal pad has no
// + or −, so "split the $84 dinner three ways" could not be typed there even
// though the field understands it. On a touch screen the amount field shows
// this instead of the system keyboard; "Keyboard" hands back to the system's.
// Keys keep the field focused (pointerdown is cancelled), and every press goes
// through keypadInsert, so the caret and selection behave as typed text does.
import { keypadInsert } from "../lib/amount-expr.js";
import { haptic } from "../lib/app-data.js";
import { Icon } from "./misc-ui.js";

const ROWS = [
  ["7", "8", "9", "\u00f7"],
  ["4", "5", "6", "\u00d7"],
  ["1", "2", "3", "\u2212"],
  [".", "0", "back", "+"],
];
const NAMES: Record<string, string> = { "\u00f7": "Divide", "\u00d7": "Times", "\u2212": "Minus", "+": "Plus", ".": "Point", back: "Delete" };

export interface AmountKeypadProps {
  inputRef: { current: HTMLInputElement | null };
  value: string;
  onChange: (v: string) => void;
  onDone: () => void;
  onKeyboard: () => void;
}

export function AmountKeypad({ inputRef, value, onChange, onDone, onKeyboard }: AmountKeypadProps) {
  const press = (key: string) => {
    const el = inputRef.current;
    const start = el ? el.selectionStart ?? value.length : value.length;
    const end = el ? el.selectionEnd ?? start : start;
    const r = keypadInsert(value, start, end, key);
    haptic();
    onChange(r.value);
    requestAnimationFrame(() => { try { el && el.setSelectionRange(r.caret, r.caret); } catch (e) { /* not a text input */ } });
  };
  const keep = (e: React.SyntheticEvent) => e.preventDefault();
  return <div className="keypad" role="group" aria-label="Amount keypad" onPointerDown={keep} onMouseDown={keep}>
    {ROWS.map((row, i) => <div className="keypad-row" key={i}>
      {row.map((k) => <button key={k} type="button" tabIndex={-1}
        className={"keypad-key" + ("+\u2212\u00d7\u00f7".includes(k) ? " keypad-key--op" : "")}
        aria-label={NAMES[k] || k} onClick={() => press(k)}>
        {k === "back" ? <Icon name="backspace" size={18} /> : k}
      </button>)}
    </div>)}
    <div className="keypad-row">
      <button type="button" tabIndex={-1} className="keypad-key keypad-key--quiet" onClick={() => press("clear")}>Clear</button>
      <button type="button" tabIndex={-1} className="keypad-key keypad-key--quiet" onClick={onKeyboard}>Keyboard</button>
      <button type="button" tabIndex={-1} className="keypad-key keypad-key--done" onClick={onDone}>Done</button>
    </div>
  </div>;
}
