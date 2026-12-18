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
import { auditEntries, describeQuarantine } from "../lib/invariants.js";
import { readQuarantine, writeQuarantine } from "../lib/quarantine.js";
import type { Entry } from "../types.js";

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
