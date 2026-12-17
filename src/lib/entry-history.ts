  // Entry history with restore (review §4.12). Each activity line about an
  // entry carries a `ref`: which entry it is about, what happened, and — for
  // an edit, an end or a delete — the entry as it was before. From that the
  // Activity page can open the entry and put the earlier version back.
  //
  // Pure: the plan for a restore is worked out here and carried out by the
  // budget actions, which own the writes, the undo and the log.

  export type EntryOp = "add" | "edit" | "end" | "delete" | "restore";
  export interface EntryRef {
    entryId: string | number;
    op: EntryOp;
    /** The entry before the change (edit, end, delete). */
    snap?: Record<string, any>;
  }

  // The server stores a ref as jsonb and hands it back through
  // jsonb_strip_nulls, so nulls are dropped here first: what is sent is
  // exactly what comes back, and a merge never sees two versions of a line.
  export function stripNulls(v) {
    if (Array.isArray(v)) return v.map(stripNulls);
    if (v && typeof v === "object") {
      const out = {};
      Object.keys(v).forEach((k) => {
        if (v[k] === null || v[k] === void 0) return;
        out[k] = stripNulls(v[k]);
      });
      return out;
    }
    return v;
  }
  // What a saved version keeps: the entry's own stored fields — the columns of
  // the server's entry_versions table, which mirror entries. Anything else on
  // the object (display-only extras) is left out, so what is sent is exactly
  // what a reload hands back.
  export const SNAP_FIELDS = ["id", "desc", "type", "amount", "startDate", "repeats", "recurEvery", "recurUnit",
    "recurDays", "recurNth", "bankingDay", "accountId", "toAccountId", "recurEnd", "category", "notes",
    "monthlyAmounts", "userId", "transferDirection", "copiedFrom"];
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  export function snapOf(entry) {
    const out = {};
    SNAP_FIELDS.forEach((k) => {
      const v = entry[k];
      if (v === null || v === void 0) return;
      // "" is how a loaded entry says "no end date" / "no account"; the
      // server stores those as null, so they travel as absent.
      if ((k === "recurEnd" || k === "accountId" || k === "toAccountId" || k === "startDate") && v === "") return;
      if (k === "userId" && !UUID.test(String(v))) return;
      if (k === "transferDirection" && v !== "in" && v !== "out") return;
      out[k] = stripNulls(v);
    });
    return out;
  }
  export function entryRef(op: EntryOp, entryId, snap?): EntryRef {
    const ref: EntryRef = { entryId, op };
    if (snap) ref.snap = snapOf(snap);
    return ref;
  }

  // The fields that make up "a version" of an entry: what someone edits. Not
  // its id, owner, provenance or dates the split bookkeeping manages.
  export const VERSION_FIELDS = ["desc", "type", "amount", "category", "notes", "repeats", "recurUnit", "recurEvery",
    "recurDays", "recurNth", "monthlyAmounts", "transferDirection", "accountId", "toAccountId", "bankingDay"];
  // "", null and absent all mean "not set" (a loaded entry says "" where a
  // saved version leaves the field out).
  const blank = (v) => v === void 0 || v === null || v === "" ? null : v;
  const same = (a, b) => JSON.stringify(blank(a)) === JSON.stringify(blank(b));

  export type RestorePlan =
    | { action: "readd"; entry: Record<string, any> }
    | { action: "unend"; entry: Record<string, any> }
    | { action: "edit"; targetId: string | number; data: Record<string, any> }
    | { action: "none"; reason: string };

  export function planEntryRestore(entries, ref: EntryRef | null | undefined): RestorePlan {
    if (!ref || !ref.snap) return { action: "none", reason: "There is no earlier version saved for this change." };
    const list = Array.isArray(entries) ? entries : [];
    const snap = ref.snap;
    const byId = (id) => list.find((e) => String(e.id) === String(id));
    if (ref.op === "delete") {
      if (byId(snap.id)) return { action: "none", reason: "This entry is already back." };
      return { action: "readd", entry: { ...snap } };
    }
    if (ref.op === "end") {
      const cur = byId(snap.id);
      if (!cur) return { action: "readd", entry: { ...snap } };
      if (same(cur.recurEnd || null, snap.recurEnd || null)) return { action: "none", reason: "This entry already runs as it did before." };
      const entry = { ...cur };
      if (snap.recurEnd) entry.recurEnd = snap.recurEnd;
      else delete entry.recurEnd;
      return { action: "unend", entry };
    }
    if (ref.op === "edit") {
      // The edit may have split the entry, so the current version lives under
      // ref.entryId (the id the change produced), not snap.id.
      const cur = byId(ref.entryId) || byId(snap.id);
      if (!cur) return { action: "none", reason: "This entry has since been deleted. Restore the delete first." };
      const data = { ...cur };
      let changed = false;
      VERSION_FIELDS.forEach((k) => {
        if (same(cur[k], snap[k])) return;
        changed = true;
        if (snap[k] === void 0) delete data[k];
        else data[k] = snap[k];
      });
      if (!changed) return { action: "none", reason: "This entry already matches that version." };
      return { action: "edit", targetId: cur.id, data };
    }
    return { action: "none", reason: "Nothing to restore for this change." };
  }
