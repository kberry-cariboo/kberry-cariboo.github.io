// One set of rules for what a person may type, used by every form.
//
// Each form used to decide for itself: one refused a negative amount, the
// next quietly turned "abc" into $0.00, a third took 1e9 or 12.345 and
// rounded it without a word. The server refuses a bad save (schema.sql,
// cf_payload_problems), and lib/invariants.ts quarantines a bad record that
// got in anyway — but both of those are after the fact. This is the front
// door: the same limits, said to the person at the field, before anything is
// saved.
//
// Every check returns { ok, value } or { ok: false, error }, where the error
// is a sentence for the field ("Amount needs a number, like 120.50."). They
// are pure, take the raw text as typed, and never throw.

// Amounts. The server's ceiling is 1e12 cents; a household's figure is never
// near it, and a number that large is a typo (an extra few zeros, or a pasted
// account number). $999,999,999.99 is the most any single field may hold.
export const MONEY_MAX_CENTS = 99_999_999_999;
// The same years the server and the quarantine accept.
export const DATE_MIN_YEAR = 1900;
export const DATE_MAX_YEAR = 2200;
export const DATE_MIN = `${DATE_MIN_YEAR}-01-01`;
export const DATE_MAX = `${DATE_MAX_YEAR}-12-31`;
// Names and notes: long enough for anything real, short enough that a paste
// of a whole statement into a name field is caught.
export const NAME_MAX = 120;
export const NOTES_MAX = 2000;

export type Check<T> = { ok: true; value: T; error?: undefined } | { ok: false; error: string; value?: undefined };
const ok = <T>(value: T): Check<T> => ({ ok: true, value });
const no = <T>(error: string): Check<T> => ({ ok: false, error });

const money = (cents: number) => "$" + (cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface MoneyRules {
  label?: string;
  /** Empty is an error (true) or a valid null (false). */
  required?: boolean;
  /** Below zero allowed: an opening balance, a correction. Amounts with a type (income/expense) are never negative. */
  allowNegative?: boolean;
  /** Zero allowed. An entry of $0.00 means nothing; a target of $0 is a real choice. */
  allowZero?: boolean;
  minCents?: number;
  maxCents?: number;
}
// Text as typed into an amount field → whole cents. Accepts "1234.5",
// "1,234.50", "$1,234.50", " 12 ", "-40" (if allowed). Refuses "abc", "1e5",
// "12.345", "1.2.3", Infinity, and anything over the ceiling.
export function checkMoney(raw: unknown, rules: MoneyRules = {}): Check<number | null> {
  const { label = "Amount", required = true, allowNegative = false, allowZero = false } = rules;
  const text = (raw == null ? "" : String(raw)).trim().replace(/[$\s]/g, "").replace(/,(?=\d{3}(\D|$))/g, "").replace(/\u2212/g, "-");
  if (text === "") return required ? no(`${label} is needed.`) : ok(null);
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return no(`${label} needs a number, like 120.50.`);
  const neg = text.startsWith("-");
  const [, frac = ""] = text.replace("-", "").split(".");
  if (frac.length > 2) return no(`${label} can have at most two decimal places.`);
  const cents = Math.round(Number(text) * 100);
  if (!Number.isFinite(cents)) return no(`${label} needs a number, like 120.50.`);
  if (neg && cents !== 0 && !allowNegative) return no(`${label} can\u2019t be negative.`);
  if (cents === 0 && !allowZero) return no(`${label} needs to be more than zero.`);
  const max = Math.min(rules.maxCents ?? MONEY_MAX_CENTS, MONEY_MAX_CENTS);
  if (Math.abs(cents) > max) return no(`${label} can\u2019t be more than ${money(max)}.`);
  if (rules.minCents != null && cents < rules.minCents) return no(`${label} can\u2019t be less than ${money(rules.minCents)}.`);
  return ok(cents);
}

export interface NumberRules {
  label?: string;
  required?: boolean;
  min: number;
  max: number;
  /** Decimal places allowed; 0 means a whole number. */
  decimals?: number;
  unit?: string;
}
// A plain number with bounds: an interest rate, a day of the month, "every
// N weeks". Refuses exponent notation and more decimals than the field means.
export function checkNumber(raw: unknown, rules: NumberRules): Check<number | null> {
  const { label = "This", required = true, min, max, decimals = 0, unit = "" } = rules;
  const text = (raw == null ? "" : String(raw)).trim().replace(/%$/, "").trim();
  if (text === "") return required ? no(`${label} is needed.`) : ok(null);
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return no(`${label} needs a number.`);
  const frac = text.split(".")[1] || "";
  if (frac.length > decimals) return no(decimals === 0 ? `${label} needs a whole number.` : `${label} can have at most ${decimals} decimal place${decimals === 1 ? "" : "s"}.`);
  const n = Number(text);
  if (!Number.isFinite(n)) return no(`${label} needs a number.`);
  if (n < min || n > max) return no(`${label} needs to be between ${min}${unit} and ${max}${unit}.`);
  return ok(n);
}

export const checkPercent = (raw: unknown, rules: Partial<NumberRules> = {}) =>
  checkNumber(raw, { label: "Rate", min: 0, max: 100, decimals: 3, unit: "%", ...rules });

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isRealIsoDate = (s: string) => {
  const m = ISO.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < DATE_MIN_YEAR || y > DATE_MAX_YEAR || mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
};
const humanDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
};

export interface DateRules {
  label?: string;
  required?: boolean;
  /** ISO YYYY-MM-DD, inclusive. */
  min?: string;
  max?: string;
  /** Said when below min, e.g. "The end date can't be before the start." */
  minMessage?: string;
  maxMessage?: string;
}
// An ISO date (what every date field in the app hands back): a real calendar
// day between 1900 and 2200, inside any bounds the field sets.
export function checkDate(raw: unknown, rules: DateRules = {}): Check<string | null> {
  const { label = "Date", required = true } = rules;
  const text = (raw == null ? "" : String(raw)).trim();
  if (text === "") return required ? no(`${label} is needed.`) : ok(null);
  if (!ISO.test(text)) return no(`${label} isn\u2019t a date the app can read.`);
  if (!isRealIsoDate(text)) {
    const y = +text.slice(0, 4);
    return y < DATE_MIN_YEAR || y > DATE_MAX_YEAR
      ? no(`${label} needs a year between ${DATE_MIN_YEAR} and ${DATE_MAX_YEAR}.`)
      : no(`${label} isn\u2019t a real day on the calendar.`);
  }
  if (rules.min && text < rules.min) return no(rules.minMessage || `${label} can\u2019t be before ${humanDate(rules.min)}.`);
  if (rules.max && text > rules.max) return no(rules.maxMessage || `${label} can\u2019t be after ${humanDate(rules.max)}.`);
  return ok(text);
}

export interface TextRules { label?: string; required?: boolean; max?: number }
// Trimmed text with a length ceiling. Control characters (a paste from a
// PDF, a stray tab) are folded to spaces.
export function checkText(raw: unknown, rules: TextRules = {}): Check<string> {
  const { label = "Name", required = true, max = NAME_MAX } = rules;
  const text = (raw == null ? "" : String(raw)).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ").trim();
  if (!text) return required ? no(`${label} is needed.`) : ok("");
  if (text.length > max) return no(`${label} can be at most ${max} characters (it has ${text.length}).`);
  return ok(text);
}

// The attributes a numeric <input> carries so the browser's own spinner and
// keyboard agree with the rules above.
export const MONEY_INPUT_MAX = String(MONEY_MAX_CENTS / 100);
export const MONEY_INPUT_MIN = "-" + MONEY_INPUT_MAX;
/** Keep a stored cents figure inside the money limits (for fields that save as you type). */
export const clampCents = (c: number, allowNegative = true) =>
  !Number.isFinite(c) ? 0 : Math.min(MONEY_MAX_CENTS, Math.max(allowNegative ? -MONEY_MAX_CENTS : 0, Math.round(c)));
