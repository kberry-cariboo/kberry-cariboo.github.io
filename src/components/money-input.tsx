// The money field: one input that takes amounts the household's way.
import { useState } from "../lib/runtime.js";
import { MONEY_MAX_CENTS } from "../lib/validate.js";
  export interface MoneyInputProps {
    value: any;
    onChange: (...args: any[]) => any;
    style?: any;
    inputRef?: any;
    [prop: string]: any;
  }
  export function MoneyInput({ value, onChange, style, inputRef, ...rest }: MoneyInputProps) {
    const [focused, setFocused] = useState(false);
    const display = (() => {
      if (focused) return value;
      const n = parseFloat(value);
      if (value === "" || value == null || isNaN(n)) return value ?? "";
      return n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    })();
    return <input
      {...rest}
      ref={inputRef}
      type="text"
      inputMode="decimal"
      value={display}
      onFocus={(e) => {
          setFocused(true);
          rest.onFocus && rest.onFocus(e);
        }}
      onBlur={(e) => {
          setFocused(false);
          rest.onBlur && rest.onBlur(e);
        }}
      onChange={(e) => {
          const raw = e.target.value.replace(/,/g, "");
          // Digits, at most two decimals, and nothing past the app-wide money ceiling.
          if (raw === "" || /^\d*\.?\d{0,2}$/.test(raw) && !(parseFloat(raw) * 100 > MONEY_MAX_CENTS)) onChange(raw);
        }}
      style={style}
    />;
  }
