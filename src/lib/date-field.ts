// A date field in the app's own format (review §2.5). The browser's
// <input type="date"> shows the *browser's* language — mm/dd/yyyy on an
// American-English phone in a household that chose 1.234,56 — so the field is
// text in the household's number locale, with the native calendar still a
// button away. Values in and out are always ISO (YYYY-MM-DD).

export interface DatePattern { order: ("y" | "m" | "d")[]; sep: string; placeholder: string }

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const cache: Record<string, DatePattern> = {};

// The order and separator the locale uses for an all-numeric date, read from
// Intl rather than a table: en-CA 2026-09-03, de-DE 03.09.2026, fr-FR
// 03/09/2026, en-US 09/03/2026.
export function datePattern(locale = "en-CA"): DatePattern {
  if (cache[locale]) return cache[locale];
  let order: DatePattern["order"] = ["y", "m", "d"];
  let sep = "-";
  try {
    const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(2026, 8, 3));
    const o = parts.filter((p) => p.type === "year" || p.type === "month" || p.type === "day").map((p) => p.type[0] as "y" | "m" | "d");
    const lit = parts.find((p) => p.type === "literal");
    if (o.length === 3) order = o;
    if (lit) sep = lit.value.trim() || lit.value;
  } catch (e) { /* the ISO default stands */ }
  const word = { y: "yyyy", m: "mm", d: "dd" };
  return (cache[locale] = { order, sep, placeholder: order.map((k) => word[k]).join(sep) });
}

export function isRealDate(y: number, m: number, d: number) {
  if (!(y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1)) return false;
  return d <= new Date(y, m, 0).getDate();
}

export function formatDateField(iso: string, locale = "en-CA") {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return "";
  const p = datePattern(locale);
  const v = { y: m[1], m: m[2], d: m[3] };
  return p.order.map((k) => v[k]).join(p.sep);
}

// What was typed, as ISO, or null. Accepts the locale's own order with any of
// - . / or space between the parts, ISO always (it is unambiguous: a four-digit
// part first), and eight bare digits in the locale's order (a phone's number
// pad has no separator keys). A two-digit year is not guessed at.
export function parseDateField(text: string, locale = "en-CA"): string | null {
  const s = String(text || "").trim();
  if (!s) return null;
  const p = datePattern(locale);
  let parts: string[] | null = null;
  let order = p.order;
  const iso = /^(\d{4})[-./ ](\d{1,2})[-./ ](\d{1,2})$/.exec(s);
  if (iso) { parts = iso.slice(1); order = ["y", "m", "d"]; }
  else if (/^\d{8}$/.test(s)) {
    const w = { y: 4, m: 2, d: 2 };
    let i = 0;
    parts = p.order.map((k) => { const x = s.slice(i, i + w[k]); i += w[k]; return x; });
  } else {
    const m = /^(\d{1,4})[-./ ]+(\d{1,4})[-./ ]+(\d{1,4})$/.exec(s);
    if (m) parts = m.slice(1);
  }
  if (!parts) return null;
  const v: Record<string, number> = {};
  for (let i = 0; i < 3; i++) {
    if (order[i] === "y" && parts[i].length !== 4) return null;
    if (order[i] !== "y" && parts[i].length > 2) return null;
    v[order[i]] = Number(parts[i]);
  }
  if (!isRealDate(v.y, v.m, v.d)) return null;
  return `${pad(v.y, 4)}-${pad(v.m)}-${pad(v.d)}`;
}

// The digits typed so far laid out in the locale's pattern, with the separator
// added as soon as a part is full: 2026 → "2026-", 03 → "03.". Phones' number
// pads have no separator keys, so without this 20261015 reads as one number.
export function maskDateDigits(digits: string, locale = "en-CA") {
  const p = datePattern(locale);
  const w = { y: 4, m: 2, d: 2 };
  let out = "";
  let i = 0;
  for (let k = 0; k < 3 && i < digits.length; k++) {
    const part = digits.slice(i, i + w[p.order[k]]);
    i += part.length;
    out += part;
    if (part.length === w[p.order[k]] && k < 2) out += p.sep;
  }
  return out;
}

// What the field should hold after a keystroke. Only a digit added at the end
// of text this mask produced (or of nothing) is re-laid out; deleting, editing
// in the middle, or typing one's own separators is left exactly as typed.
export function autoSeparate(prev: string, next: string, locale = "en-CA", atEnd = true) {
  // A separator typed right after the one the mask just added (a keyboard
  // user typing 2026-10-15 in full) is the same separator, not a second one.
  if (atEnd && next.length === prev.length + 1 && next.startsWith(prev) && /[-./ ]$/.test(next)
    && prev.endsWith(datePattern(locale).sep) && prev === maskDateDigits(prev.replace(/\D/g, ""), locale)) return prev;
  if (!atEnd || next.length !== prev.length + 1 || !next.startsWith(prev) || !/\d$/.test(next)) return next;
  const prevDigits = prev.replace(/\D/g, "");
  const masked = maskDateDigits(prevDigits, locale);
  // Also the mask less its last separator: backspaced over to fix a digit.
  if (prev !== masked && prev !== masked.slice(0, -datePattern(locale).sep.length)) return next;
  const digits = prevDigits + next.slice(-1);
  return digits.length > 8 ? next : maskDateDigits(digits, locale);
}
