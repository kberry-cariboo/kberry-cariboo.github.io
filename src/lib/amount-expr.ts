// Calculator-style amounts (review §2.5): "120+45", "3*12.50", "(80+20)/2".
// Returns cents, or null when the text is not a well-formed sum. Only digits,
// one decimal point per number, + − * / and brackets are accepted — nothing is
// ever handed to eval. Thousands separators and a leading currency symbol are
// ignored so a pasted "$1,200.00" still reads as an amount.

export function evalAmount(text: string): number | null {
  if (text == null) return null;
  const src = String(text).replace(/[\s,$€£¥]/g, "").replace(/[\u2212\u2013]/g, "-").replace(/[×x]/g, "*").replace(/÷/g, "/");
  if (!src) return null;
  let i = 0;
  const peek = () => src[i];
  const num = (): number | null => {
    const m = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const factor = (): number | null => {
    if (peek() === "-") { i++; const v = factor(); return v == null ? null : -v; }
    if (peek() === "+") { i++; return factor(); }
    if (peek() === "(") {
      i++;
      const v = expr();
      if (v == null || peek() !== ")") return null;
      i++;
      return v;
    }
    return num();
  };
  const term = (): number | null => {
    let v = factor();
    while (v != null && (peek() === "*" || peek() === "/")) {
      const op = src[i++];
      const r = factor();
      if (r == null) return null;
      if (op === "/" && r === 0) return null;
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  function expr(): number | null {
    let v = term();
    while (v != null && (peek() === "+" || peek() === "-")) {
      const op = src[i++];
      const r = term();
      if (r == null) return null;
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  const v = expr();
  if (v == null || i !== src.length || !Number.isFinite(v)) return null;
  return Math.round(v * 100);
}

// True when the text has an operator in it, i.e. it is worth showing "= $165.00".
export const isExpression = (text: string) => /\d\s*[-+*/×÷\u2212]\s*[\d(]/.test(String(text || ""));

// The on-screen keypad (review §2.5): what pressing `key` does to the text
// with the selection [start, end). Digits, ".", and the four operators insert;
// "back" deletes the selection or the character before the caret; "clear"
// empties. An operator typed straight after another replaces it, so a slip
// from + to − is one press. Returns the new text and caret position.
export function keypadInsert(value: string, start: number, end: number, key: string): { value: string; caret: number } {
  const v = String(value || "");
  let s = Math.max(0, Math.min(start ?? v.length, v.length));
  const e = Math.max(s, Math.min(end ?? s, v.length));
  if (key === "clear") return { value: "", caret: 0 };
  if (key === "back") {
    if (e > s) return { value: v.slice(0, s) + v.slice(e), caret: s };
    if (s === 0) return { value: v, caret: 0 };
    return { value: v.slice(0, s - 1) + v.slice(s), caret: s - 1 };
  }
  const ops = "+-*/";
  let ins = key === "\u2212" ? "-" : key === "\u00d7" ? "*" : key === "\u00f7" ? "/" : key;
  if (!/^[0-9.+\-*/]$/.test(ins)) return { value: v, caret: s };
  let before = v.slice(0, s);
  const after = v.slice(e);
  if (ops.includes(ins)) {
    if (!before && ins !== "-") return { value: v, caret: s };
    if (before && ops.includes(before[before.length - 1])) { before = before.slice(0, -1); s--; }
  }
  if (ins === ".") {
    const num = /[0-9.]*$/.exec(before)![0];
    if (num.includes(".")) return { value: v, caret: s };
    if (!num) ins = "0.";
  }
  return { value: before + ins + after, caret: before.length + ins.length };
}
