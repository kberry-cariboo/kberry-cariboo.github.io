import { genId, safeStorage, useMemo, useState } from "../lib/runtime.js";
import { dollarsToCents } from "../lib/migrate.js";
import { humanShortDate, localDateStr, parseDate } from "../lib/dates.js";
import { fmt } from "../lib/format.js";
import { aiCanRun, aiErrorMessage, callClaude } from "../lib/ai.js";
import { FieldLabel, PillToggle, SheetHandle, Toggle } from "./primitives.js";
import { Icon } from "./misc-ui.js";
import { toast } from "../lib/toast.js";
import { OFX_HEADERS, looksLikeOfx, ofxToRows, parseOfx } from "../lib/ofx.js";
  // Minimal, dependency-free CSV parser (RFC 4180-ish): handles quoted
  // fields with embedded commas/newlines and doubled-quote escapes, since
  // real bank exports routinely quote the description column. A naive
  // text.split(",").split("\n") breaks the moment a description contains a
  // comma — which for a "Vendor, Inc." style payee is common enough to matter.
  export function parseCSV(text) {
    // A byte-order mark (Excel's "CSV UTF-8", several banks) would otherwise
    // be glued to the first header and stop "Date" being recognised.
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const rows = [];
    let row = [], field = "", inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else inQuotes = false;
        } else field += c;
        continue;
      }
      if (c === '"') inQuotes = true;
      else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        if (row.length > 1 || row[0] !== "") rows.push(row);
        row = [];
        field = "";
      } else field += c;
    }
    if (field !== "" || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows.map((r) => r.map((f) => f.trim()));
  }
  // Remembering a bank (review §3). Each bank's export has its own header
  // row, so the header row is the key: the next statement from the same bank
  // opens with the columns, sign and date order chosen last time. Kept on this
  // device only — it describes files on this device, not the budget.
  export const CSV_MAPS_KEY = "cf_csv_maps";
  export function csvLayoutKey(headers: string[]): string {
    return (headers || []).map((h) => String(h || "").trim().toLowerCase().replace(/\s+/g, " ")).join("|");
  }
  export interface CsvMapping { dateCol: number; descCol: number; amountMode: string; amountCol: number; debitCol: number; creditCol: number; flipSign: boolean; dateOrder: CsvDateOrder | null }
  // A saved mapping is only used if every column it names still exists.
  export function usableCsvMapping(m: any, width: number): CsvMapping | null {
    if (!m || typeof m !== "object") return null;
    const col = (c) => Number.isInteger(c) && c >= -1 && c < width;
    if (![m.dateCol, m.descCol, m.amountCol, m.debitCol, m.creditCol].every(col)) return null;
    if (m.amountMode !== "single" && m.amountMode !== "split") return null;
    return { dateCol: m.dateCol, descCol: m.descCol, amountMode: m.amountMode, amountCol: m.amountCol, debitCol: m.debitCol, creditCol: m.creditCol,
      flipSign: !!m.flipSign, dateOrder: m.dateOrder === "dmy" || m.dateOrder === "mdy" ? m.dateOrder : null };
  }
  const readCsvMaps = () => { try { return JSON.parse(safeStorage.get(CSV_MAPS_KEY) || "{}") || {}; } catch (e) { return {}; } };
  export const loadCsvMapping = (headers: string[]) => usableCsvMapping(readCsvMaps()[csvLayoutKey(headers)], (headers || []).length);
  export const saveCsvMapping = (headers: string[], m: CsvMapping) => {
    const all = readCsvMaps();
    all[csvLayoutKey(headers)] = m;
    // The twenty most recent layouts is plenty for anyone's banks.
    const keys = Object.keys(all);
    if (keys.length > 20) keys.slice(0, keys.length - 20).forEach((k) => delete all[k]);
    safeStorage.set(CSV_MAPS_KEY, JSON.stringify(all));
  };
  // Which way round a file's nn/nn/yyyy dates are. Canadian banks export
  // both: month-first (US style) and day-first. The two can't be told apart
  // from one ambiguous row, so the order is decided once per file
  // (detectCsvDateOrder) and the user can override it on the mapping step.
  export type CsvDateOrder = "mdy" | "dmy";
  const SLASH_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;
  // A calendar date that exists, as YYYY-MM-DD, or null. Without this check an
  // impossible month went straight through: "25/03/2026" read month-first
  // became "2026-25-03", which the schedule engine rolls over into January
  // 2028, a year the user may not even have.
  export function csvYmd(y: number, m: number, d: number): string | null {
    if (!(y >= 1900 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1)) return null;
    const t = new Date(y, m - 1, d);
    if (t.getFullYear() !== y || t.getMonth() !== m - 1 || t.getDate() !== d) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  // Looks at every value in the date column. A first part above 12 can only
  // be a day, and a second part above 12 only a day too, which settles it.
  // Returns null when nothing settles it (every value has both parts ≤ 12) or
  // when the file contradicts itself; the caller then asks.
  export function detectCsvDateOrder(values: string[]): CsvDateOrder | null {
    let dmy = false, mdy = false;
    for (const v of values || []) {
      const m = (v || "").trim().match(SLASH_DATE);
      if (!m) continue;
      if (+m[1] > 12) dmy = true;
      if (+m[2] > 12) mdy = true;
    }
    return dmy && !mdy ? "dmy" : mdy && !dmy ? "mdy" : null;
  }
  // Tries the unambiguous ISO form first, then nn/nn/yyyy in the given order,
  // then native Date parsing for anything else (e.g. "Jan 5, 2026"). Anything
  // that isn't a real calendar date comes back null, which the preview marks
  // as an invalid row and never imports.
  export function parseCsvDate(str, order: CsvDateOrder = "mdy") {
    const s = (str || "").trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) return csvYmd(+m[1], +m[2], +m[3]);
    m = s.match(SLASH_DATE);
    if (m) return order === "dmy" ? csvYmd(+m[3], +m[2], +m[1]) : csvYmd(+m[3], +m[1], +m[2]);
    // Anything else numeric-looking is a form we don't know the order of;
    // the native parser would guess month-first, which is how this went
    // wrong in the first place.
    if (/^[\d\s/.-]+$/.test(s)) return null;
    const d = new Date(s);
    if (!isNaN(d.getTime())) return csvYmd(d.getFullYear(), d.getMonth() + 1, d.getDate());
    return null;
  }
  // Strips currency symbols/thousands separators; treats parenthesized
  // amounts ("($42.50)") as negative, matching common statement formatting.
  export function parseCsvAmount(str) {
    let s = (str || "").trim();
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) {
      neg = true;
      s = s.slice(1, -1);
    }
    s = s.replace(/[^0-9.-]/g, "");
    if (s.startsWith("-")) {
      neg = true;
      s = s.slice(1);
    }
    if (!s) return null;
    const n = parseFloat(s);
    if (isNaN(n)) return null;
    return neg ? -n : n;
  }
  export const CSV_DATE_HINTS = ["date", "posted", "transaction date", "post date"];
  export const CSV_DESC_HINTS = ["description", "memo", "payee", "name", "merchant"];
  export const CSV_AMOUNT_HINTS = ["amount", "value"];
  export const CSV_DEBIT_HINTS = ["debit", "withdrawal", "money out"];
  export const CSV_CREDIT_HINTS = ["credit", "deposit", "money in"];
  export function guessColumn(headers, hints) {
    const lower = headers.map((h) => (h || "").toLowerCase());
    for (const hint of hints) {
      const idx = lower.findIndex((h) => h === hint);
      if (idx >= 0) return idx;
    }
    for (const hint of hints) {
      const idx = lower.findIndex((h) => h.includes(hint));
      if (idx >= 0) return idx;
    }
    return -1;
  }
  // Bank CSV → one-time entries. Three steps: pick a file, confirm which
  // columns are date/description/amount (pre-guessed from the header row),
  // then review a preview (with likely duplicates flagged against existing
  // entries) before anything is actually added.
  // Rows per classification request. Descriptions are short, so the limit that
  // matters is the reply: one {index, category} pair per row, all of which has
  // to fit inside max_tokens. 60 keeps a batch comfortably inside the 4000 we
  // ask for while still importing a year of transactions in a handful of
  // calls.
  export const CSV_AI_BATCH = 60;
  export interface CsvImportModalProps {
    show: any;
    onClose: (...args: any[]) => any;
    onImport: (...args: any[]) => any;
    // Called with the occurrence ids of scheduled bills the statement shows
    // were paid, when the reader leaves "mark them paid" on.
    onMarkPaid?: (occIds: string[]) => void;
    categories?: string[];
    existingEntries?: any[];
    scheduledOccurrences?: any[];
    apiKey?: string;
    isOffline?: boolean;
  }
  // A scheduled occurrence as the import sees it: enough to match a
  // statement row and to mark the bill paid.
  interface ScheduledOcc { id?: string; date: Date | number; amount: number; desc: string; paid?: boolean }
  export function CsvImportModal({ show, onClose, onImport, onMarkPaid, categories = [], existingEntries = [], scheduledOccurrences = [], apiKey = "", isOffline = false }: CsvImportModalProps) {
    const [step, setStep] = useState("upload");
    const [fileName, setFileName] = useState("");
    const [headers, setHeaders] = useState([]);
    const [dataRows, setDataRows] = useState([]);
    const [parseErr, setParseErr] = useState("");
    const [dateCol, setDateCol] = useState(-1);
    // null = decide from the file (detectCsvDateOrder), else the user's choice.
    const [dateOrderPick, setDateOrderPick] = useState<CsvDateOrder | null>(null);
    const [descCol, setDescCol] = useState(-1);
    const [amountMode, setAmountMode] = useState("single");
    const [amountCol, setAmountCol] = useState(-1);
    const [debitCol, setDebitCol] = useState(-1);
    const [creditCol, setCreditCol] = useState(-1);
    const [flipSign, setFlipSign] = useState(false);
    const [remembered, setRemembered] = useState(false);
    // Set when the file was OFX/QFX: its columns are known, so the mapping
    // step only asks for the category.
    const [ofxInfo, setOfxInfo] = useState<{ count: number; skipped: number; currency: string | null } | null>(null);
    // The order the file's dates were detected in (null: can't tell), whether
    // it has any dd/mm-or-mm/dd dates at all, and the order actually used.
    const dateValues = useMemo(() => dateCol >= 0 ? dataRows.map((r) => r[dateCol]) : [], [dataRows, dateCol]);
    const detectedOrder = useMemo(() => detectCsvDateOrder(dateValues), [dateValues]);
    const hasSlashDates = useMemo(() => dateValues.some((v) => SLASH_DATE.test((v || "").trim())), [dateValues]);
    const dateOrder: CsvDateOrder = dateOrderPick || detectedOrder || "mdy";
    // Bank exports are overwhelmingly expenses, so default to "Other" (never
    // the raw categories[0] — that's "Income" in the app's own default list,
    // a bad first guess for a pile of card transactions) when it exists,
    // otherwise fall back to whatever's alphabetically first.
    const [category, setCategory] = useState(() => {
      if (categories.includes("Other")) return "Other";
      const sorted = [...categories].sort((a, b) => a.localeCompare(b));
      return sorted[0] || "";
    });
    const [skipDuplicates, setSkipDuplicates] = useState(true);
    // Reconciliation: a statement row that matches a scheduled bill is proof
    // the bill went out, so the import offers to tick it paid. On by default;
    // it is one switch, and an undo follows.
    const [markMatched, setMarkMatched] = useState(true);
    const [excludedRows, setExcludedRows] = useState(() => new Set());
    // Rows flagged as duplicates that the user has ticked back on. "Skip
    // likely duplicates" is a bulk default, not a verdict — the match is
    // best-effort (and now matches scheduled occurrences within a few days,
    // which is looser still), so a wrong flag has to cost one click rather
    // than forcing the whole option off to rescue one row.
    const [keptDuplicates, setKeptDuplicates] = useState(() => new Set());
    // Per-row category overrides, keyed by row index. Empty means "use the
    // bulk category chosen on the mapping step", so the import works exactly
    // as before if nothing here is ever touched.
    const [rowCats, setRowCats] = useState({});
    const [catBusy, setCatBusy] = useState(false);
    const [catErr, setCatErr] = useState("");
    const [catCount, setCatCount] = useState(0);
    const sortedCats = useMemo(() => [...categories].sort((a, b) => a.localeCompare(b)), [categories]);
    const reset = () => {
      setStep("upload");
      setFileName("");
      setHeaders([]);
      setDataRows([]);
      setParseErr("");
      setDateCol(-1);
      setDateOrderPick(null);
      setDescCol(-1);
      setAmountMode("single");
      setAmountCol(-1);
      setDebitCol(-1);
      setCreditCol(-1);
      setFlipSign(false);
      setExcludedRows(new Set());
      setRowCats({});
      setCatErr("");
      setCatCount(0);
      setOfxInfo(null);
    };
    const close = () => {
      reset();
      onClose();
    };
    const handleFile = (file) => {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const text = String(ev.target.result || "");
          if (looksLikeOfx(text) || /\.(ofx|qfx)$/i.test(file.name || "")) {
            const stmt = parseOfx(text);
            if (!stmt.transactions.length) {
              setParseErr(stmt.skipped
                ? "That OFX file has transactions, but none could be read (missing date or amount)."
                : "That OFX file has no transactions in it.");
              return;
            }
            setHeaders(OFX_HEADERS);
            setDataRows(ofxToRows(stmt));
            setParseErr("");
            setDateCol(0);
            setDescCol(1);
            setAmountMode("single");
            setAmountCol(2);
            setDebitCol(-1);
            setCreditCol(-1);
            setFlipSign(false);
            setDateOrderPick(null);
            setRemembered(false);
            setOfxInfo({ count: stmt.transactions.length, skipped: stmt.skipped, currency: stmt.currency });
            setFileName(file.name);
            setStep("map");
            return;
          }
          setOfxInfo(null);
          const rows = parseCSV(text);
          if (rows.length < 2) {
            setParseErr("That file doesn't look like a CSV with a header row and at least one data row.");
            return;
          }
          const [hdr, ...rest] = rows;
          setHeaders(hdr);
          setDataRows(rest);
          setParseErr("");
          setDateCol(guessColumn(hdr, CSV_DATE_HINTS));
          setDescCol(guessColumn(hdr, CSV_DESC_HINTS));
          const guessedAmount = guessColumn(hdr, CSV_AMOUNT_HINTS);
          const guessedDebit = guessColumn(hdr, CSV_DEBIT_HINTS);
          const guessedCredit = guessColumn(hdr, CSV_CREDIT_HINTS);
          if (guessedAmount < 0 && (guessedDebit >= 0 || guessedCredit >= 0)) {
            setAmountMode("split");
            setDebitCol(guessedDebit);
            setCreditCol(guessedCredit);
          } else {
            setAmountMode("single");
            setAmountCol(guessedAmount);
          }
          const saved = loadCsvMapping(hdr);
          setRemembered(!!saved);
          if (saved) {
            setDateCol(saved.dateCol);
            setDescCol(saved.descCol);
            setAmountMode(saved.amountMode);
            setAmountCol(saved.amountCol);
            setDebitCol(saved.debitCol);
            setCreditCol(saved.creditCol);
            setFlipSign(saved.flipSign);
            setDateOrderPick(saved.dateOrder);
          }
          setFileName(file.name);
          setStep("map");
        } catch (err: any) {
          setParseErr("Couldn't read that file: " + (err.message || "unknown error"));
        }
      };
      reader.onerror = () => setParseErr("Couldn't read that file.");
      reader.readAsText(file);
    };
    // Every parsed row, with its resolved date/desc/amount/type and a
    // best-effort duplicate flag — computed fresh each time the mapping
    // changes so the preview always reflects the current column choices.
    //
    // A statement row can already be in the budget two ways, and both have to
    // be checked. The obvious one is an entry someone typed in. The one that
    // used to be missed is a **scheduled occurrence of a recurring entry**:
    // this only compared against `existingEntries.filter((e) => !e.repeats)`,
    // so importing a bank statement into a budget that already forecasts Rent
    // produced a second Rent as a one-time entry — double-counted in the
    // running balance and in Budget vs Actual, with "Possible duplicate"
    // never firing because the recurring original was excluded from the
    // comparison. Most rows on a statement are bills the budget predicted, so
    // that was the common case, not the corner one.
    //
    // Occurrences match within a few days rather than on the exact date: a
    // scheduled date is a prediction, and a bill due on the 1st routinely
    // posts on the 3rd. A typed one-time entry's date came from reality, so
    // it keeps the exact-date rule it always had.
    const parsedRows = useMemo(() => {
      if (step !== "preview" && step !== "map") return [];
      const existingKeys = new Set(
        existingEntries.filter((e) => !e.repeats).map((e) => `${e.startDate}|${Math.abs(e.amount)}`)
      );
      const OCCURRENCE_DAY_WINDOW = 3;
      const byAmount: Record<string, ScheduledOcc[]> = {};
      (scheduledOccurrences || []).forEach((o: ScheduledOcc) => {
        const k = String(Math.abs(o.amount));
        (byAmount[k] = byAmount[k] || []).push(o);
      });
      // One bill, one statement row: two $45 charges three days apart are two
      // payments, and the second must not be swallowed by the first's bill.
      // Among the candidates an unpaid bill wins over a paid one, then the
      // nearest date.
      const used = new Set<ScheduledOcc>();
      const matchOccurrence = (dateStr: string | null, amountCents: number): ScheduledOcc | null => {
        const near = byAmount[String(Math.abs(amountCents))];
        if (!near || !dateStr) return null;
        const t = parseDate(dateStr);
        if (!t || isNaN(t.getTime())) return null;
        const when = t.getTime();
        const best = near
          .filter((o) => !used.has(o) && Math.abs((+o.date - when) / 864e5) <= OCCURRENCE_DAY_WINDOW)
          .sort((a, b) => (a.paid ? 1 : 0) - (b.paid ? 1 : 0) || Math.abs(+a.date - when) - Math.abs(+b.date - when))[0] || null;
        if (best) used.add(best);
        return best;
      };
      return dataRows.map((r, i) => {
        const date = dateCol >= 0 ? parseCsvDate(r[dateCol], dateOrder) : null;
        const desc = descCol >= 0 ? (r[descCol] || "").trim() : "";
        let rawAmount = null;
        if (amountMode === "single") {
          rawAmount = amountCol >= 0 ? parseCsvAmount(r[amountCol]) : null;
          if (rawAmount != null && flipSign) rawAmount = -rawAmount;
        } else {
          const debit = debitCol >= 0 ? parseCsvAmount(r[debitCol]) : null;
          const credit = creditCol >= 0 ? parseCsvAmount(r[creditCol]) : null;
          if (credit) rawAmount = Math.abs(credit);
          else if (debit) rawAmount = -Math.abs(debit);
        }
        const type = rawAmount != null && rawAmount >= 0 ? "income" : "expense";
        const amountCents = rawAmount != null ? dollarsToCents(Math.abs(rawAmount)) : null;
        const valid = !!date && !!desc && rawAmount != null;
        const matchedEntry = valid && existingKeys.has(`${date}|${amountCents}`);
        const matchedOcc = !matchedEntry && valid ? matchOccurrence(date, amountCents) : null;
        const isDuplicate = !!matchedEntry || !!matchedOcc;
        const duplicateReason = matchedOcc ? `${matchedOcc.paid ? "Scheduled and already paid" : "Matches your scheduled"}: ${matchedOcc.desc} on ${humanShortDate(localDateStr(new Date(matchedOcc.date)))}` : matchedEntry ? "Already entered with this date and amount" : "";
        return { i, date, desc, amountCents, type, valid, isDuplicate, duplicateReason, dupKind: matchedOcc ? "scheduled" : matchedEntry ? "entered" : "", occId: matchedOcc && matchedOcc.id ? String(matchedOcc.id) : "", occDesc: matchedOcc ? matchedOcc.desc : "", occPaid: !!(matchedOcc && matchedOcc.paid) };
      });
    }, [dataRows, dateCol, dateOrder, descCol, amountMode, amountCol, debitCol, creditCol, flipSign, step, existingEntries, scheduledOccurrences]);
    // All hooks must run before this — React requires the same hooks in the
    // same order on every render, so the early return for a closed modal has
    // to come after every useState/useMemo above, not before.
    if (!show) return null;
    const dupSuppressed = (r) => skipDuplicates && r.isDuplicate && !keptDuplicates.has(r.i);
    const willImport = (r) => r.valid && !excludedRows.has(r.i) && !dupSuppressed(r);
    // Bills to tick paid: matched, not paid yet, and not being imported as a
    // new entry instead (a row the reader kept is their call that it isn't
    // that bill).
    const toMark = onMarkPaid ? parsedRows.filter((r) => r.valid && r.dupKind === "scheduled" && r.occId && !r.occPaid && !willImport(r)) : [];
    const marking = markMatched && toMark.length > 0;
    const toggleRow = (r) => {
      // For a row currently held back by the duplicate flag, the tick means
      // "import this one after all" — flipping excludedRows instead would
      // leave the checkbox visibly inert, since the flag suppresses it either
      // way.
      if (dupSuppressed(r)) {
        setKeptDuplicates((prev) => new Set(prev).add(r.i));
        setExcludedRows((prev) => {
          const next = new Set(prev);
          next.delete(r.i);
          return next;
        });
        return;
      }
      if (r.isDuplicate && keptDuplicates.has(r.i)) {
        setKeptDuplicates((prev) => {
          const next = new Set(prev);
          next.delete(r.i);
          return next;
        });
        return;
      }
      setExcludedRows((prev) => {
        const next = new Set(prev);
        next.has(r.i) ? next.delete(r.i) : next.add(r.i);
        return next;
      });
    };
    const rowsToImport = parsedRows.filter(willImport);
    // Classifies each row's description against the household's own category
    // list. Everything lands in the preview as an editable dropdown rather
    // than being applied on import, so a wrong guess costs one click and the
    // user still reviews every row before anything is written.
    const autoCategorize = async () => {
      const rows = parsedRows.filter((r) => r.valid);
      if (!rows.length || !sortedCats.length) return;
      setCatBusy(true);
      setCatErr("");
      const validIndices = new Set(rows.map((r) => r.i));
      const schema = {
        type: "object",
        properties: {
          assignments: {
            type: "array",
            items: {
              type: "object",
              properties: {
                index: { type: "integer", description: "The row number given in the list." },
                // Constraining to an enum is what stops the model inventing a
                // category that doesn't exist in this household — the reply
                // can only name one the user already has.
                category: { type: "string", enum: sortedCats }
              },
              required: ["index", "category"],
              additionalProperties: false
            }
          }
        },
        required: ["assignments"],
        additionalProperties: false
      };
      const next = {};
      try {
        for (let start = 0; start < rows.length; start += CSV_AI_BATCH) {
          const batch = rows.slice(start, start + CSV_AI_BATCH);
          const list = batch.map((r) => `${r.i}. ${r.desc} — ${r.type} ${fmt(r.amountCents)}`).join("\n");
          const { data } = await callClaude({
            system: "You categorise personal bank transactions. Use only the categories you are given. Where a description is ambiguous, pick the closest fit rather than a generic catch-all.",
            messages: [{ role: "user", content: `Assign exactly one category to each transaction below. Return one assignment per transaction, using the row number shown.\n\nAvailable categories: ${sortedCats.join(", ")}\n\nTransactions:\n${list}` }],
            schema,
            maxTokens: 4e3,
            effort: "low",
            apiKey
          });
          ((data && data.assignments) || []).forEach((a) => {
            // Guard the index too: the schema pins the category to a real one,
            // but nothing stops a row number being echoed back wrong, and a
            // stray key would silently categorise a row the user never saw.
            if (validIndices.has(a.index) && sortedCats.includes(a.category)) next[a.index] = a.category;
          });
        }
        setRowCats((prev) => ({ ...prev, ...next }));
        setCatCount(Object.keys(next).length);
      } catch (e) {
        setCatErr(aiErrorMessage(e));
      } finally {
        setCatBusy(false);
      }
    };
    const doImport = () => {
      const newEntries = rowsToImport.map((r) => ({
        id: genId(),
        desc: r.desc,
        type: r.type,
        amount: r.amountCents,
        category: rowCats[r.i] || category,
        notes: "",
        startDate: r.date,
        repeats: false,
        recurEvery: 1,
        recurUnit: "month",
        recurDays: [],
        recurEnd: "",
        monthlyAmounts: null,
        importedFrom: fileName || "CSV"
      }));
      if (!ofxInfo) saveCsvMapping(headers, { dateCol, descCol, amountMode, amountCol, debitCol, creditCol, flipSign, dateOrder: dateOrderPick });
      if (newEntries.length) onImport(newEntries);
      if (marking && onMarkPaid) onMarkPaid([...new Set(toMark.map((r) => r.occId))]);
      const parts = [];
      if (newEntries.length) parts.push(`Imported ${newEntries.length} entr${newEntries.length === 1 ? "y" : "ies"} from ${fileName}`);
      if (marking) parts.push(`marked ${toMark.length} bill${toMark.length === 1 ? "" : "s"} paid`);
      const msg = parts.join(", ");
      toast(msg.charAt(0).toUpperCase() + msg.slice(1));
      close();
    };
    const colOptions = (value, onChange, placeholder) => <select
      className="field-input"
      value={value}
      onChange={(e) => onChange(parseInt(e.target.value, 10))}
    >
      <option value={-1}>{placeholder}</option>
      {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
    </select>;
    return <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Import bank file">
      <div className="modal-card csvimport-modal-card" onClick={(e) => e.stopPropagation()}>
        <SheetHandle onDismiss={close} />
        <div className="cf-row-between mb-16">
          <div className="modal-title-lg mb-0">Import bank file</div>
          <button onClick={close} aria-label="Close" className="cf-close-x">✕</button>
        </div>
        {step === "upload" && <>
          <label className="csvimport-drop-zone">
            <Icon name="upload" size={22} />
            <span>Choose a CSV, OFX or QFX file</span>
            <input
              type="file"
              accept=".csv,.ofx,.qfx,text/csv,application/x-ofx,application/vnd.intu.qfx"
              className="hidden"
              onChange={(e) => handleFile(e.target.files[0])}
            />
          </label>
          {parseErr && <div className="field-error-text mt-8">{parseErr}</div>}
        </>}
        {step === "map" && <>
          {remembered && <div className="notice notice--sm mb-12" data-tone="info" role="status">
            <Icon name="check-circle" size={14} />
            <span className="notice-msg">Set up the way you imported this bank's file last time.</span>
          </div>}
          {ofxInfo ? <div className="txl mb-14">
            {fileName}
            {" \u2014 "}
            {ofxInfo.count}
            {ofxInfo.count === 1 ? " transaction" : " transactions"}
            {ofxInfo.currency ? ` in ${ofxInfo.currency}` : ""}
            {". OFX files say which column is which, so there's nothing to map."}
            {ofxInfo.skipped > 0 && <div className="hint mt-4">
              {ofxInfo.skipped}
              {ofxInfo.skipped === 1 ? " transaction was" : " transactions were"}
              {" missing a date or amount and will be left out."}
            </div>}
          </div> : <>
          <div className="txl mb-14">
            {fileName}
            {" — "}
            {dataRows.length}
            {" row"}
            {dataRows.length !== 1 ? "s" : ""}
            . Confirm which columns to use:
          </div>
          <div className="mb-12">
            <label className="field-label">Date column</label>
            {colOptions(dateCol, setDateCol, "— Select —")}
          </div>
          {hasSlashDates && <div className="mb-12 csv-date-order">
            <label className="field-label">Dates are written</label>
            <PillToggle
              options={[{ id: "mdy", label: "Month / Day / Year" }, { id: "dmy", label: "Day / Month / Year" }]}
              value={dateOrder}
              onChange={setDateOrderPick}
            />
            <div className="hint mt-4">
              {detectedOrder && !dateOrderPick ? `Detected from the file: ${detectedOrder === "dmy" ? "day first" : "month first"}.` : !detectedOrder && !dateOrderPick ? "Every date in this file could be read either way — check this matches your bank before importing." : "Set by you."}
            </div>
          </div>}
          <div className="mb-12">
            <label className="field-label">Description column</label>
            {colOptions(descCol, setDescCol, "— Select —")}
          </div>
          <div className="mb-12">
            <PillToggle
              options={[{ id: "single", label: "One amount column" }, { id: "split", label: "Separate debit / credit" }]}
              value={amountMode}
              onChange={setAmountMode}
            />
          </div>
          {amountMode === "single" ? <>
            <div className="mb-12">
              <label className="field-label">Amount column</label>
              {colOptions(amountCol, setAmountCol, "— Select —")}
            </div>
            <Toggle value={flipSign} onChange={setFlipSign} label="Flip sign (negative = income)" />
          </> : <div className="entry-form-row2">
            <div>
              <label className="field-label">Debit (money out) column</label>
              {colOptions(debitCol, setDebitCol, "— Select —")}
            </div>
            <div>
              <label className="field-label">Credit (money in) column</label>
              {colOptions(creditCol, setCreditCol, "— Select —")}
            </div>
          </div>}
          </>}
          <div className="mt-12">
            <FieldLabel
              helpLabel="Default category"
              help="A starting point for every row. On the next step you can set categories row by row, or have Claude suggest them from the descriptions."
            >
              Default category
            </FieldLabel>
            <select className="field-input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {sortedCats.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="oem-footer-row">
            <button
              onClick={() => setStep("upload")}
              className="cf-btn cf-btn--secondary mr-auto"
            >
              ← Back
            </button>
            <button onClick={close} className="cf-btn cf-btn--secondary">Cancel</button>
            <button
              onClick={() => setStep("preview")}
              disabled={dateCol < 0 || descCol < 0 || (amountMode === "single" ? amountCol < 0 : debitCol < 0 && creditCol < 0) || !category}
              className="cf-btn cf-btn--primary btn-pad-24"
            >
              Preview →
            </button>
          </div>
        </>}
        {step === "preview" && <>
          <div className="cf-row-between mb-12">
            <span className="txl">
              {rowsToImport.length}
              {" of "}
              {parsedRows.length}
              {" row"}
              {parsedRows.length !== 1 ? "s" : ""}
              {" will be imported"}
              {(() => {
                const v = parsedRows.filter((r) => r.valid);
                const sch = v.filter((r) => r.dupKind === "scheduled").length;
                const dup = v.filter((r) => r.dupKind === "entered").length;
                return <span className="csvimport-counts">{` \u2014 ${v.length - sch - dup} new \u00B7 ${dup} likely duplicate${dup === 1 ? "" : "s"} \u00B7 ${sch} already scheduled`}</span>;
              })()}
            </span>
            <label className="cf-row cf-gap-6 fs-3xs">
              <input
                type="checkbox"
                checked={skipDuplicates}
                onChange={(e) => setSkipDuplicates(e.target.checked)}
              />
              Skip likely duplicates
            </label>
          </div>
          <div className="cf-row cf-gap-10 cf-wrap mb-12">
            <button
              onClick={autoCategorize}
              disabled={catBusy || isOffline || !aiCanRun(apiKey) || !parsedRows.some((r) => r.valid)}
              title={isOffline ? "You're offline — categorising needs a connection." : !aiCanRun(apiKey) ? "AI is off. Add your own Anthropic API key in Settings → AI key, or ask whoever set up CashFlow to turn on shared AI." : void 0}
              className="cf-btn cf-btn--secondary"
            >
              {catBusy ? "Categorising…" : "✦ Suggest categories"}
            </button>
            {catCount > 0 && !catBusy && <span className="field-hint-text">
              {"Claude set "}
              {catCount}
              {" categor"}
              {catCount === 1 ? "y" : "ies"}
              {" — review them below before importing."}
            </span>}
          </div>
          {catErr && <div className="field-error-text mb-12">{catErr}</div>}
          {toMark.length > 0 && <div className="csvimport-reconcile mb-12">
            <label className="cf-row cf-gap-8">
              <input type="checkbox" checked={markMatched} onChange={(e) => setMarkMatched(e.target.checked)} />
              <span>
                <strong>{`Mark ${toMark.length} scheduled bill${toMark.length === 1 ? "" : "s"} paid`}</strong>
                <span className="txl">{toMark.length === 1 ? " \u2014 this row matches one you already planned." : " \u2014 these rows match bills you already planned."}</span>
              </span>
            </label>
            <div className="csvimport-reconcile-list txl">
              {toMark.slice(0, 6).map((r) => r.occDesc).join(", ")}
              {toMark.length > 6 ? `, and ${toMark.length - 6} more` : ""}
            </div>
          </div>}
          <div className="hscroll csvimport-preview-wrap" role="region" aria-label="Import preview">
            <table className="forecast-table">
              <thead>
                <tr className="thead-row">
                  {["", "Date", "Description", "Amount", "Type", "Category"].map((h) => <th
                    key={h}
                    className="forecast-th"
                  >
                    {h}
                  </th>)}
                </tr>
              </thead>
              <tbody>
                {parsedRows.map((r) => {
                const excluded = !willImport(r);
                return <tr key={r.i} className="forecast-tr" style={{ opacity: excluded ? 0.45 : 1 }}>
                  <td>
                    {r.valid && <input
                      type="checkbox"
                      aria-label={`Import row ${r.i + 1}: ${r.desc || "untitled"}`}
                      checked={willImport(r)}
                      onChange={() => toggleRow(r)}
                    />}
                  </td>
                  <td className="forecast-td-date">{r.date || "—"}</td>
                  <td className="forecast-desc-cell">
                    {r.desc || "—"}
                    {!r.valid && <span className="field-error-text">{" Couldn't parse this row"}</span>}
                    {r.isDuplicate && (r.dupKind === "scheduled"
                      ? <span className="yoy-tag csvimport-tag-scheduled" title={r.duplicateReason}>Scheduled bill</span>
                      : <span className="yoy-tag yoy-tag--gone" title={r.duplicateReason}>Possible duplicate</span>)}
                    {r.isDuplicate && r.duplicateReason && <div className="csvimport-dup-reason">
                      {r.duplicateReason}
                    </div>}
                  </td>
                  <td className="cf-text-mono-13">{r.amountCents != null ? fmt(r.amountCents) : "—"}</td>
                  <td>{r.type}</td>
                  <td>
                    {r.valid && <select
                      className="field-input csvimport-cat-select"
                      aria-label={`Category for ${r.desc || "row " + (r.i + 1)}`}
                      value={rowCats[r.i] || category}
                      onChange={(e) => setRowCats((prev) => ({ ...prev, [r.i]: e.target.value }))}
                    >
                      {sortedCats.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>}
                  </td>
                </tr>;
              })}
              </tbody>
            </table>
          </div>
          <div className="oem-footer-row">
            <button
              onClick={() => setStep("map")}
              className="cf-btn cf-btn--secondary mr-auto"
            >
              ← Back
            </button>
            <button onClick={close} className="cf-btn cf-btn--secondary">Cancel</button>
            <button
              onClick={doImport}
              disabled={rowsToImport.length === 0 && !marking}
              className="cf-btn cf-btn--primary btn-pad-24"
            >
              {rowsToImport.length === 0 && marking ? `Mark ${toMark.length} paid`
                : `Import ${rowsToImport.length} entr${rowsToImport.length === 1 ? "y" : "ies"}${marking ? ` \u00b7 mark ${toMark.length} paid` : ""}`}
            </button>
          </div>
        </>}
      </div>
    </div>;
  }
