import { centsToDollars } from "./migrate.js";
import { localDateStr, parseDate } from "./dates.js";
import { toast } from "./toast.js";
  // Extracted from app-data.js (round-9 AR4 remainder) — pure code motion.
  // Money is stored as integer cents everywhere at rest (state, localStorage,
  // the cloud payload) — see migrate.js's schema v8 migration, which also
  // defines dollarsToCents/centsToDollars (it needs them at module-load time,
  // before this file's consts would exist). roundMoney now rounds to the
  // nearest whole cent (an integer), not the nearest 1/100 of a dollar; the
  // two coincide at every existing call site since those are all
  // post-arithmetic "fold" points (proration, splits, percentages) that can
  // land on a fractional cent.
  export const roundMoney = (n: number | string): number => Math.round(Number(n) + Number.EPSILON);
  // One negative-number convention app-wide: a minus sign, never parentheses
  // (parens + red was double-encoding, and mixed with signed amounts elsewhere).
  // `n` is cents.
  // The household's currency and number formatting. Pushed in from App the
  // same way holidays are (setStoredHolidays) — fmt() is called from about
  // ninety places, none of which have access to React state, and threading a
  // formatter through all of them would be a much larger change than the
  // feature is worth.
  //
  // Only 2-decimal currencies are offered. Money is integer cents everywhere
  // at rest, so a 0-decimal currency (yen) or a 3-decimal one (dinar) would
  // need the storage model changed, not just the formatting — offering one
  // here would produce amounts that are quietly wrong by a factor of ten.
  export const CURRENCIES = [
    { code: "CAD", name: "Canadian dollar" },
    { code: "USD", name: "US dollar" },
    { code: "EUR", name: "Euro" },
    { code: "GBP", name: "Pound sterling" },
    { code: "AUD", name: "Australian dollar" },
    { code: "NZD", name: "New Zealand dollar" },
    { code: "CHF", name: "Swiss franc" },
    { code: "SEK", name: "Swedish krona" },
    { code: "NOK", name: "Norwegian krone" },
    { code: "DKK", name: "Danish krone" },
    { code: "PLN", name: "Polish z\u0142oty" },
    { code: "MXN", name: "Mexican peso" },
    { code: "BRL", name: "Brazilian real" },
    { code: "ZAR", name: "South African rand" },
    { code: "INR", name: "Indian rupee" },
    { code: "SGD", name: "Singapore dollar" },
    { code: "HKD", name: "Hong Kong dollar" }
  ];
  // Number formatting only — which separators go where. Kept deliberately
  // short and described by what each one looks like rather than by country,
  // because that is the actual choice being made: someone in Ireland wanting
  // 1.234,56 should not have to know which locale tag produces it.
  export const NUMBER_LOCALES = [
    { code: "en-CA", name: "1,234.56  (comma / point)" },
    { code: "de-DE", name: "1.234,56  (point / comma)" },
    { code: "fr-FR", name: "1 234,56  (space / comma)" },
    { code: "en-IN", name: "1,23,456.78  (Indian grouping)" },
    { code: "de-CH", name: "1\u2019234.56  (apostrophe / point)" }
  ];
  export const DEFAULT_CURRENCY = "CAD";
  export const DEFAULT_LOCALE = "en-CA";
  export let _money: { locale: string; currency: string; symbol: string; nf: Intl.NumberFormat | null } = { locale: DEFAULT_LOCALE, currency: DEFAULT_CURRENCY, symbol: "$", nf: null };
  // The symbol on its own, which is what the app's own sign convention needs:
  // a leading minus, then the symbol, then the grouped number. Intl's
  // style:"currency" puts the sign wherever the locale wants it and would
  // give three different shapes across the app's tiles and tables.
  export function currencySymbol(locale: string, currency: string): string {
    // An unknown locale tag used to throw here and leave the currency code as
    // the symbol ("CAD 1,234.56") while the number itself fell back to the
    // default locale. Fall back the same way for both. Past that — an
    // unsupported currency, or an engine without narrowSymbol — the code
    // itself is always intelligible even if it isn't pretty.
    for (const loc of [locale, DEFAULT_LOCALE]) {
      try {
        const parts = new Intl.NumberFormat(loc, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0);
        const sym = parts.find((p) => p.type === "currency");
        if (sym && sym.value) return sym.value;
      } catch (e) {
        // try the next
      }
    }
    return currency + "\u00a0";
  }
  // One date presentation for the whole app, in the household's chosen locale.
  //
  // There were four. The Entries table printed ISO (2026-01-01), its own
  // From/To filters sat directly above it as native inputs showing the
  // browser's format, the Forecast printed "Aug 28", and the mobile Entries
  // card printed "Jan 1" — so a user comparing a filter to the row beneath it
  // was reading two conventions eight pixels apart.
  //
  // One format — the locale's medium date — with the year included where it
  // carries information. The ledgers (Monthly, Calendar, Forecast) are scoped to
  // a year, so they pass that year as the context and a row inside it reads
  // "Aug 28": repeating "2026" down every row of a 2026 budget is noise, and
  // omitting it on the one row that *isn't* 2026 would be a bug. The Entries
  // list is not a ledger — it lists entry *definitions*, whose start dates can
  // be years old and whose end dates are often in another year — so it passes
  // null and always shows the year.
  export let _dateFmt: { short: Intl.DateTimeFormat | null; withYear: Intl.DateTimeFormat | null } = { short: null, withYear: null };
  export function buildDateFormats(locale: string) {
    const mk = (opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat | null => {
      try {
        return new Intl.DateTimeFormat(locale, opts);
      } catch (e) {
        try {
          return new Intl.DateTimeFormat(DEFAULT_LOCALE, opts);
        } catch (e2) {
          return null;
        }
      }
    };
    _dateFmt = {
      short: mk({ month: "short", day: "numeric" }),
      withYear: mk({ month: "short", day: "numeric", year: "numeric" })
    };
  }
  // `d` is a Date or a YYYY-MM-DD string. `contextYear` is the year the
  // surrounding view is showing; the year is appended when the date is not in
  // it. Pass null to always append it.
  export function fmtDate(d: Date | string | null | undefined, contextYear?: number | string | null): string {
    const date = typeof d === "string" ? parseDate(d) : d;
    if (!date || isNaN(date.getTime())) return typeof d === "string" ? d : "\u2014";
    const showYear = contextYear === null || contextYear === void 0 ? true : date.getFullYear() !== Number(contextYear);
    const f = showYear ? _dateFmt.withYear : _dateFmt.short;
    if (f) return f.format(date);
    // No Intl at all: the ISO date is wrong-looking but never ambiguous.
    return localDateStr(date);
  }
  export function setMoneyFormat(locale?: string | null, currency?: string | null) {
    const loc = locale || DEFAULT_LOCALE;
    const cur = currency || DEFAULT_CURRENCY;
    if (_money.locale === loc && _money.currency === cur && _money.nf) return;
    let nf: Intl.NumberFormat | null = null;
    try {
      nf = new Intl.NumberFormat(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    } catch (e) {
      // A locale tag the engine doesn't know must not take the app down; the
      // default grouping is still readable.
      try {
        nf = new Intl.NumberFormat(DEFAULT_LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      } catch (e2) {
        nf = null;
      }
    }
    _money = { locale: loc, currency: cur, symbol: currencySymbol(loc, cur), nf };
    buildDateFormats(loc);
  }
  setMoneyFormat(DEFAULT_LOCALE, DEFAULT_CURRENCY);
  // The bare symbol, for the handful of places that put one beside an input
  // rather than formatting a number — the alert threshold, an opening balance,
  // a goal target. They were literal "$" characters, which is how a household
  // set to euros ends up typing into a box labelled with a dollar sign.
  export const moneySymbol = () => _money.symbol;
  // One amount convention app-wide, and this is where it is written down.
  //
  //   A column that names the direction — the In and Out columns of Monthly
  //   and Forecast — shows an *unsigned* figure. The heading is the
  //   direction; a minus sign under a column headed "Out" says the same thing
  //   twice, and a positive one under it would be a contradiction.
  //
  //   A single amount that has to carry both directions — the Entries table,
  //   and every card layout, which has no columns to name it — is *signed*,
  //   via fmt(signedAmount(e), true).
  //
  // The sign always comes from here rather than a hand-rolled "+"/"-" prefix:
  // two sites built their own and so didn't follow this function's negative
  // convention (a minus, never parentheses) or the household's currency
  // symbol.
  // Negatives carry a true minus sign (U+2212), not a hyphen: it is the
  // width of the plus sign, so signed figures line up in a column of tabular
  // numbers, and a screen reader says "minus". Exports never go through here
  // — CSV columns are raw numbers — so nothing downstream parses it.
  export const MINUS = "\u2212";
  export const fmt = (n: number | null | undefined, showSign = false): string => {
    if (n === void 0 || n === null || isNaN(n)) return "\u2014";
    const d = Math.abs(centsToDollars(n));
    const abs = _money.nf ? _money.nf.format(d) : d.toFixed(2);
    const sym = _money.symbol;
    if (n < 0) return `${MINUS}${sym}${abs}`;
    if (showSign && n > 0) return `+${sym}${abs}`;
    return `${sym}${abs}`;
  };
  // Rolls over to millions rather than running the k tier forever — without
  // it a $15M axis tick reads "$15000k". (mini-recharts' own defaultFmt
  // already tiers this way; the charts pass this formatter instead, so it
  // needs to agree.)
  export const fmtAxisK = (v: number): string => {
    const d = Math.abs(centsToDollars(v));
    const sign = (v < 0 ? MINUS : "") + _money.symbol;
    // The zero line read "$0k" before — the suffix was unconditional.
    if (d === 0) return _money.symbol + "0";
    return d >= 1e6 ? sign + (d / 1e6).toFixed(1) + "M" : sign + (d / 1e3).toFixed(0) + "k";
  };
  // One download path for every export (CSV here, JSON backup in App.js and
  // Settings). The old inline version built a *detached* anchor and revoked
  // the object URL on the very next line — both are fine on desktop and both
  // are unreliable on mobile: some engines ignore a click on an element that
  // isn't in the document, and revoking synchronously can abort a download
  // that hasn't started yet. This appends the anchor, clicks it, and defers
  // the revoke past the navigation. It also reports failure instead of
  // silently doing nothing, which matters because Settings names local export
  // as the only backup path and the app nudges for one every 30 days.
  // Resolve a stored user id to a display name. Ids are what get stamped on
  // entries and overrides — names are editable in Settings, so a stored copy
  // would go stale the moment someone corrected theirs — and this is the one
  // place that turns one back into something to show.
  //
  // Returns "" when there is nobody to name: a legacy row with no author, a
  // household of one (where "by Ken" on every row is noise), or an id no
  // longer in the member list. Callers render nothing at all in that case
  // rather than "Unknown".
  export function memberName(userId: string | null | undefined, members: Array<{ user_id: string; full_name?: string | null; email?: string | null } | null> | null | undefined, opts: { always?: boolean; selfId?: string } = {}) {
    if (!userId || !Array.isArray(members) || members.length < 2 && !opts.always) return "";
    const m = members.find((x) => x && x.user_id === userId);
    if (!m) return "";
    if (opts.selfId && m.user_id === opts.selfId) return "you";
    return m.full_name || m.email || "";
  }
  export function downloadBlob(filename: string, blob: Blob): boolean {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
          a.remove();
        } catch (e) {
          // The anchor may already be gone if the page navigated; nothing
          // to clean up and nothing the user needs to hear about.
        }
      }, 4e4);
      return true;
    } catch (e) {
      toast("Couldn't save the file on this device. Try again from a desktop browser.");
      return false;
    }
  }
  // One CSV cell. Quoted when it holds a separator, quote or line break, and
  // defused when it is text a spreadsheet would run as a formula: a cell that
  // starts with = + - @ (or a tab / carriage return, which some spreadsheets
  // skip before looking) is a formula to Excel, Sheets and LibreOffice.
  // Descriptions reach exports from bank imports, AI replies and other
  // household members, so "=HYPERLINK(...)" in one would otherwise run on
  // whoever opens the file. A leading apostrophe is the convention all three
  // read as "this is text". Numbers are left alone: -12.5 is a value, not a
  // formula, and must stay a number in the sheet.
  export function csvCell(v: unknown): string {
    if (v === null || v === void 0) return "";
    let s = String(v);
    if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  // The leading byte-order mark is what makes Excel open a UTF-8 CSV as UTF-8:
  // without it, "Café" and "Épicerie" arrive as mojibake on Windows.
  export function csvText(rows: unknown[][], headers: unknown[]): string {
    return "\uFEFF" + [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
  }
  export function downloadCSV(filename: string, rows: unknown[][], headers: unknown[]): boolean {
    return downloadBlob(filename, new Blob([csvText(rows, headers)], { type: "text/csv;charset=utf-8" }));
  }
  export function printView(title: string) {
    const prev = document.title;
    document.title = title;
    window.print();
    document.title = prev;
  }
  export function fmtVarRange(monthlyAmounts: number[] | Record<string, number> | null | undefined): string {
    try {
      const vals = (Array.isArray(monthlyAmounts) ? monthlyAmounts : Object.values(monthlyAmounts || {})).map(Number).filter((v) => !isNaN(v)).map(centsToDollars);
      if (!vals.length) return "Variable";
      const mn = Math.min(...vals), mx = Math.max(...vals);
      const k = (v: number) => v >= 1e6 ? _money.symbol + (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? _money.symbol + (v / 1e3).toFixed(v % 1e3 === 0 ? 0 : 1) + "k" : _money.symbol + Math.round(v);
      return mn === mx ? "\u2248 " + k(mn) : k(mn) + "\u2013" + k(mx);
    } catch (err) {
      return "Variable";
    }
  }
