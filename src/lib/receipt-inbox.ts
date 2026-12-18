// The receipt inbox (review §4.11): photos of receipts waiting to be matched
// to a bill or turned into an expense.
//
// They arrive two ways. On Android, the installed app is a share target
// (manifest.json `share_target`): sharing a photo to CashFlow POSTs it to
// ./share-receipt, which the service worker catches, parks in the
// SHARE_CACHE cache and answers with a redirect to ./?receipts=1. The page
// then takes them out of that cache (takeSharedReceipts) and into the inbox.
// Everywhere else, the inbox's own "Add photos" button does the same.
//
// The inbox lives on this device, in its own IndexedDB database: the photos
// are a few hundred KB each and the queue is a to-do list, not household data.
// A receipt leaves the inbox when it is filed onto an occurrence, which is
// where it then syncs like any other attachment.

export const SHARE_CACHE = "cf-share-inbox";
export const SHARE_PATH = "share-receipt";
export const INBOX_DB = "cf-receipt-inbox";
export const INBOX_STORE = "items";

export interface InboxItem {
  id: string;
  addedAt: string;
  dataUrl: string;
  source: "share" | "upload";
  /** What was read off it, by AI or by hand. Amount in cents. */
  desc?: string;
  amount?: number;
  date?: string;
  category?: string;
  read?: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayMs = 864e5;
const dayDiff = (a: Date, b: Date) =>
  Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / dayMs);

// What aiExtractReceipt returned, as fields for the inbox item. Total in
// dollars there, cents here. A date in the future is a misread (a receipt is
// for something already bought) and is dropped rather than trusted.
export function applyRead(item: InboxItem, got: any, categories: string[] = [], today = new Date()): InboxItem {
  const out: InboxItem = { ...item, read: true };
  if (got && typeof got.merchant === "string" && got.merchant.trim()) out.desc = got.merchant.trim().slice(0, 80);
  const total = Number(got && got.total);
  if (Number.isFinite(total) && total > 0) out.amount = Math.round(total * 100);
  const date = String((got && got.date) || "");
  // A real calendar day: JS rolls Feb 30 over to Mar 2, so read it back.
  if (DATE_RE.test(date) && iso(new Date(date + "T12:00:00")) === date && date <= iso(today)) out.date = date;
  if (got && got.category && categories.includes(got.category)) out.category = got.category;
  return out;
}

// Unpaid expenses this receipt could be for, best first. A match needs the
// amount within 10% (or $5, for small bills) and the date within ten days;
// the score weighs both, and a description that shares a word with the
// merchant breaks ties. Paid occurrences, income and transfers are left out.
export function matchCandidates(flows: any[], item: InboxItem, completed: Record<string, any> = {}, limit = 3) {
  if (!item || !(item.amount! > 0)) return [];
  const when = item.date && DATE_RE.test(item.date) ? new Date(item.date + "T12:00:00") : null;
  const words = String(item.desc || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const out: any[] = [];
  for (const f of flows || []) {
    if (!f || f.type !== "expense" || f._leg || f.projected || (completed && completed[f.id])) continue;
    const amt = f.plannedAmount !== undefined ? f.plannedAmount : f.amount;
    const gap = Math.abs(amt - item.amount!);
    const tol = Math.max(500, Math.round(item.amount! * 0.1));
    if (gap > tol) continue;
    const date = f.date instanceof Date ? f.date : new Date(f.date);
    const days = when ? Math.abs(dayDiff(date, when)) : 0;
    if (when && days > 10) continue;
    // Whole words, so "Hydro One" does not name the "Phone" bill.
    const nameWords = String(f.desc || "").toLowerCase().split(/[^a-z0-9]+/);
    const named = words.some((w) => nameWords.includes(w));
    const score = gap / tol + days / 10 - (named ? 0.5 : 0);
    out.push({ flow: f, gap, days, named, score });
  }
  out.sort((a, b) => a.score - b.score || a.flow.date - b.flow.date);
  return out.slice(0, limit);
}

// A one-time expense for a receipt that matches no bill.
export function draftEntry(item: InboxItem, fallbackCategory = "") {
  if (!(item.amount! > 0) || !item.date || !DATE_RE.test(item.date)) return null;
  return {
    desc: (item.desc || "Receipt").slice(0, 80),
    type: "expense",
    amount: item.amount,
    category: item.category || fallbackCategory,
    notes: "From the receipt inbox.",
    startDate: item.date,
    repeats: false,
    recurEvery: 1,
    recurUnit: "month",
    recurDays: [],
    recurEnd: "",
    monthlyAmounts: null,
  };
}

// The occurrence id an entry's one-time occurrence gets (see buildYearFlows).
export const occIdFor = (entryId: string, date: string) => {
  const d = new Date(date + "T12:00:00");
  return `${entryId}-${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

// ── Storage ────────────────────────────────────────────────────────────────
// Best-effort and never throws, like receipt-store.ts: without IndexedDB the
// inbox still works for the session, held in memory.
let memory: InboxItem[] = [];
let dbp: Promise<IDBDatabase | null> | null = null;
function inboxDb(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(INBOX_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(INBOX_STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
  return dbp;
}
export async function inboxAll(): Promise<InboxItem[]> {
  const db = await inboxDb();
  if (!db) return memory.slice();
  return new Promise((resolve) => {
    try {
      const req = db.transaction(INBOX_STORE, "readonly").objectStore(INBOX_STORE).getAll();
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => (a.addedAt < b.addedAt ? -1 : 1)));
      req.onerror = () => resolve(memory.slice());
    } catch (e) {
      resolve(memory.slice());
    }
  });
}
async function inboxWrite(fn: (s: IDBObjectStore) => void, mem: () => void) {
  mem();
  const db = await inboxDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(INBOX_STORE, "readwrite");
      fn(tx.objectStore(INBOX_STORE));
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    } catch (e) {
      resolve();
    }
  });
}
export const inboxPut = (item: InboxItem) =>
  inboxWrite((s) => s.put(item), () => { memory = memory.filter((m) => m.id !== item.id).concat(item); });
export const inboxDelete = (id: string) =>
  inboxWrite((s) => s.delete(id), () => { memory = memory.filter((m) => m.id !== id); });

// Takes whatever the service worker parked from a share and empties the cache.
// Returns the files as Blobs, oldest first.
export async function takeSharedReceipts(): Promise<Blob[]> {
  try {
    if (typeof caches === "undefined" || !(await caches.has(SHARE_CACHE))) return [];
    const c = await caches.open(SHARE_CACHE);
    const keys = await c.keys();
    const out: Blob[] = [];
    for (const k of [...keys].sort((a, b) => (a.url < b.url ? -1 : 1))) {
      const r = await c.match(k);
      if (r) out.push(await r.blob());
      await c.delete(k);
    }
    return out;
  } catch (e) {
    return [];
  }
}

export const inboxEvent = "cf:receipt-inbox";
