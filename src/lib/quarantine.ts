// Device-local store for records set aside by the data invariants
// (lib/invariants.ts). Written by app/use-data-guard.ts, read and cleared by
// the Settings → Backup panel (components/quarantine-panel.tsx).
import type { Quarantined } from "./invariants.js";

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
