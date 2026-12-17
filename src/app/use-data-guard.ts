// Applies lib/invariants.ts to the live entries list.
//
// It runs whenever `entries` changes, which is every way records arrive: the
// local copy on start, a cloud load, a sync from another device, an import,
// an edit. That is before the debounced autosave reads the list, so a record
// that breaks the rules is set aside before it can be saved back, not after.
//
// A broken record is moved to `cf_quarantine` (device-local, kept whole, with
// the reasons) and the activity log says so; Settings → Backup offers it as a
// download. A clean list costs one pass and changes nothing.
import { useEffect } from "../lib/runtime.js";
import { auditEntries, describeQuarantine, type Quarantined } from "../lib/invariants.js";
import type { Entry } from "../types.js";

export const QUARANTINE_KEY = "cf_quarantine";
export interface QuarantineRecord extends Quarantined {
  at: string;
}
export function readQuarantine(): QuarantineRecord[] {
  try {
    const v = JSON.parse(localStorage.getItem(QUARANTINE_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function writeQuarantine(list: QuarantineRecord[]) {
  try {
    if (list.length) localStorage.setItem(QUARANTINE_KEY, JSON.stringify(list));
    else localStorage.removeItem(QUARANTINE_KEY);
  } catch {
    // Storage full: the record still leaves the list (it must not be saved
    // back), and the console line below is the remaining trace.
  }
  window.dispatchEvent(new Event("cf-quarantine"));
}

export function useDataGuard({ entries, setEntries, logActivity }: {
  entries: Entry[];
  setEntries: (v: Entry[]) => void;
  logActivity: (kind: string, what: string) => void;
}) {
  useEffect(() => {
    const a = auditEntries(entries);
    if (!a.changed) return;
    if (a.quarantined.length) {
      const at = new Date().toISOString();
      writeQuarantine([...readQuarantine(), ...a.quarantined.map((q) => ({ ...q, at }))]);
      a.quarantined.forEach((q) => {
        console.error("[data-invariant] set aside", q.problems, q.entry);
        logActivity("data", describeQuarantine(q));
      });
    }
    a.repaired.forEach((r) => logActivity("data", `Repaired "${r.desc}": ${r.repairs.join("; ")}`));
    setEntries(a.kept);
  }, [entries, setEntries, logActivity]);
}
