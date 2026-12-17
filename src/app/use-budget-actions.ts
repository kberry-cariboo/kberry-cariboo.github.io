import { genId, useCallback } from "../lib/runtime.js";
import { expireDateForDelete, remapOccurrenceKeys, signedAmount, splitEntryEditFromCurrentMonth } from "../lib/dates.js";
import { applyYearRollforward, planYearRollforward, yearRollforwardParts } from "../lib/year-copy.js";
import { fmt, fmtDate } from "../lib/format.js";
import { MONTHS } from "../lib/app-data.js";
import { toast } from "../components/auth-misc.js";
import { entryRef, planEntryRestore } from "../lib/entry-history.js";
  // A description short enough for a log line, without cutting a word in half
  // when it already fits.
  export const logDesc = (d) => {
    const t = String(d == null ? "" : d).trim() || "Entry";
    return t.length > 40 ? t.slice(0, 39) + "\u2026" : t;
  };
  // Everything that changes the budget from the main screens: adding and
  // editing entries (split at the current month), single-date overrides,
  // marking paid, accepting a drift fix, rolling into next year, and deleting
  // with undo. Each logs to the activity feed. Moved out of App as is.
  export function useBudgetActions({ entries, setEntries, overridesByYr, setOverridesByYr, completed = {}, setCompleted, setGoals, deletedCopyIds, setDeletedCopyIds, budgetTargets, setBudgetTargets, yearConfigs, setYearConfigs, activeYear, setActiveYear, setBudgetMonth, sessionUser, logActivity, pushUndo }) {
    // Deleting entries. A repeating entry that has already run is not
    // removed: it is ended the day before the delete (expireDateForDelete),
    // so every budget year it was already part of keeps it and only the
    // dates from now on go. Anything else is removed outright. The
    // copy-provenance bookkeeping (so a deleted copy doesn't come back on the
    // next year roll-forward) applies only to real removals, and is part of
    // the undo, which puts every entry back exactly as it was — one undo for
    // the whole batch.
    //
    // `opts` is the delete dialog's choice for a repeating entry (review §3):
    // { endOn: "YYYY-MM-DD" } ends it on that date instead of yesterday (a
    // date before it starts removes it — there is nothing before it to keep),
    // and { everywhere: true } removes it from every year, past ones included.
    const deleteEntries = useCallback((ids, opts: { endOn?: string; everywhere?: boolean } = {}) => {
      const want = new Set(ids);
      const targets = entries.filter((e) => want.has(e.id));
      if (!targets.length) return { removed: [], expired: [] };
      const now = new Date();
      const endById = new Map();
      const removed = [];
      const expired = [];
      targets.forEach((e) => {
        const end = opts.everywhere ? null
          : opts.endOn && e.repeats ? (e.startDate && opts.endOn < e.startDate ? null : opts.endOn)
          : expireDateForDelete(e, now);
        if (end) {
          endById.set(e.id, end);
          expired.push(e);
        } else removed.push(e);
      });
      const removedIds = new Set(removed.map((e) => e.id));
      setEntries((prev) => prev.filter((e) => !removedIds.has(e.id)).map((e) => endById.has(e.id) ? { ...e, recurEnd: endById.get(e.id) } : e));
      removed.forEach((e) => logActivity("entry", `Deleted ${logDesc(e.desc)} \u2014 ${fmt(signedAmount(e), true)}`, entryRef("delete", e.id, e)));
      expired.forEach((e) => logActivity("entry", `Ended ${logDesc(e.desc)} \u2014 last date ${fmtDate(endById.get(e.id), null)}, earlier dates kept`, entryRef("end", e.id, e)));
      const copyIds = removed.filter((e) => e.copiedFrom !== void 0).map((e) => e.copiedFrom);
      if (copyIds.length) setDeletedCopyIds((prev) => {
        const next = { ...prev };
        copyIds.forEach((c) => {
          next[c] = true;
        });
        return next;
      });
      const label = targets.length === 1 ? `"${String(targets[0].desc || "Entry").slice(0, 30)}${String(targets[0].desc || "").length > 30 ? "\u2026" : ""}" ${expired.length ? "ended" : "deleted"}` : `${targets.length} entries ${expired.length && !removed.length ? "ended" : removed.length && !expired.length ? "deleted" : "deleted or ended"}`;
      const originals = new Map(expired.map((e) => [e.id, e]));
      pushUndo(label, () => {
        setEntries((prev) => [...prev.map((e) => originals.has(e.id) ? originals.get(e.id) : e), ...removed.filter((r) => !prev.some((e) => e.id === r.id))]);
        if (copyIds.length) setDeletedCopyIds((prev) => {
          const next = { ...prev };
          copyIds.forEach((c) => {
            delete next[c];
          });
          return next;
        });
      });
      return { removed, expired, endDate: expired.length ? endById.get(expired[0].id) : null };
    }, [entries, pushUndo, setDeletedCopyIds, setEntries, logActivity]);
    const addEntry = (data) => {
      // Stamped with the member who added it, and with nothing when no one is
      // signed in. It used to fall back to the number 1 — not anybody's id —
      // and the dashboard's personal view, which keeps entries that are yours
      // or unowned, then hid every entry added before signing in.
      const entry = { ...data, ...sessionUser && sessionUser.id ? { id: genId(), userId: sessionUser.id } : { id: genId() } };
      setEntries((prev) => [...prev, entry]);
      // Adding an expense used to raise its category's budget target, in
      // every month of every configured year, by what the entry schedules —
      // without a word. The envelope then compared the plan with a target
      // copied from the plan, so nearly every one read "Fully spent" and
      // could never say anything. Targets change when someone sets them:
      // Envelopes offers "Use the plan as targets" for exactly this.
      logActivity("entry", `Added ${logDesc(entry.desc)} \u2014 ${fmt(signedAmount(entry), true)}`, entryRef("add", entry.id));
      return entry;
    };
    // Single save path for entry edits: recurring entries with history are
    // split at the current month (past occurrences keep their old values) and
    // occurrence-keyed data from the split onward follows the new segment.
    const saveEntryEdit = (editedId, rawData) => {
      // The form's "From when?" rides on the data as _applyFrom and is never
      // stored on the entry.
      const { _applyFrom, ...data } = rawData || {};
      const res = splitEntryEditFromCurrentMonth(entries, editedId, data, new Date(), _applyFrom || null);
      setEntries(res.entries);
      // Name what changed, not just that something did — "Rent edited" is the
      // log line people complain about. The amount is the one people notice.
      const before = entries.find((e) => e.id === editedId);
      const renamed = before && before.desc !== data.desc;
      const repriced = before && before.amount !== data.amount;
      logActivity("entry", `Edited ${logDesc(before ? before.desc : data.desc)}` + (renamed ? ` \u2014 renamed to ${logDesc(data.desc)}` : "") + (repriced ? ` \u2014 ${fmt(before.amount)} \u2192 ${fmt(data.amount)}` : ""),
        // The version before the edit, under the id the entry has from now on
        // (a split gives the new segment a new id), so Activity can put it back.
        entryRef("edit", res.newId || editedId, before));
      if (res.newId) {
        setOverridesByYr((prev) => {
          const next = {};
          Object.keys(prev).forEach((y) => {
            next[y] = remapOccurrenceKeys(prev[y], editedId, res.newId, res.splitDate);
          });
          return next;
        });
        setCompleted((prev) => remapOccurrenceKeys(prev, editedId, res.newId, res.splitDate));
        setGoals((prev) => prev.map((g) => g.entryId === editedId ? { ...g, entryId: res.newId } : g));
      }
    };
    // Accepting a drifted-bill suggestion is an ordinary entry edit, and it
    // goes through the same path as one: splitEntryEditFromCurrentMonth means
    // the new amount applies from this month forward, so the months already
    // behind you keep what they actually cost. Rewriting those would destroy
    // the very actuals the suggestion was read from.
    //
    // No undo entry, deliberately: entry edits are not on the undo stack
    // anywhere else in the app, and the occurrence remapping a split can do
    // is not something a one-line revert can put back honestly.
    const applyDriftFix = (d) => {
      const before = entries.find((e) => e.id === d.entryId);
      if (!before || !d || !Number.isFinite(d.suggested)) return;
      saveEntryEdit(d.entryId, { ...before, amount: d.suggested });
      toast(`${logDesc(before.desc)} updated to ${fmt(d.suggested)} from this month on.`);
    };
    // An occurrence id is `${entryId}-${year}-${month}-${day}`, and an entry
    // id can itself contain dashes, so the date is read off the end and the
    // rest is the entry. Splitting on "-" and taking the first part named
    // "an occurrence" in the log for any such entry.
    const occurrenceOf = (eventId) => {
      const m = /^(.*)-(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(eventId));
      const src = m ? entries.find((e) => String(e.id) === m[1]) : null;
      const when = m ? `${MONTHS[parseInt(m[3], 10)] || "?"} ${m[4]}` : "";
      return { src, when };
    };
    const setOverride = (eventId, patch) => {
      // A single date changed. The Audit page has always shown these; the feed
      // shows them alongside everything else, which is how anyone finds out
      // that "the rent looks wrong" was somebody moving one month's payment.
      const { src, when } = occurrenceOf(eventId);
      logActivity("override", (patch && patch.skipped ? "Skipped " : "Changed ") + logDesc(src ? src.desc : "an occurrence") + (when ? ` on ${when}` : "") + (patch && patch.amount !== void 0 ? ` \u2014 ${fmt(patch.amount)}` : ""));
      setOverridesByYr((prev) => {
        const yOvs = { ...prev[activeYear] || {} };
        const existing = yOvs[eventId] || {};
        const history = [...existing._history || [], { ts: (new Date()).toISOString(), by: existing._by, prev: { ...existing } }].slice(-10);
        // Who made this edit, so a shared budget can answer "who moved the
        // rent?". The id is stamped rather than the name: names are editable
        // in Settings, and a stored copy would go stale the moment someone
        // corrected theirs. Every reader resolves it against the member list.
        yOvs[eventId] = { ...existing, ...patch, _savedAt: (new Date()).toISOString(), _by: sessionUser?.id || void 0, _history: history };
        return { ...prev, [activeYear]: yOvs };
      });
    };
    const clearOverride = (eventId) => {
      const { src, when } = occurrenceOf(eventId);
      logActivity("override", `Reverted ${logDesc(src ? src.desc : "an occurrence")}${when ? ` on ${when}` : ""} to its usual value`);
      setOverridesByYr((prev) => {
        const yOvs = { ...prev[activeYear] || {} };
        delete yOvs[eventId];
        return { ...prev, [activeYear]: yOvs };
      });
    };
    // Undo for marking paid and skipping (review §3). Each undo puts back
    // only the marks it changed, so a tick made since on another row stays.
    const markOccurrencesPaid = (occIds) => {
      if (!Array.isArray(occIds) || !occIds.length) return;
      setCompleted((prev) => {
        const next = { ...prev };
        occIds.forEach((id) => {
          next[id] = true;
        });
        return next;
      });
      pushUndo(`${occIds.length} marked paid`, () => setCompleted((prev) => {
        const next = { ...prev };
        occIds.forEach((id) => {
          delete next[id];
        });
        return next;
      }));
    };
    const toggleComplete = (occId) => {
      const wasPaid = !!(completed && completed[occId]);
      setCompleted((prev) => {
        const next = { ...prev };
        if (next[occId]) delete next[occId];
        else next[occId] = true;
        return next;
      });
      const { src } = occurrenceOf(occId);
      pushUndo(`${logDesc(src ? src.desc : "Payment")} ${wasPaid ? "marked unpaid" : "marked paid"}`, () => setCompleted((prev) => {
        const next = { ...prev };
        if (wasPaid) next[occId] = true;
        else delete next[occId];
        return next;
      }));
    };
    // Skipping one date. Undo restores that date's override exactly as it
    // was — including an amount someone had already changed on it.
    const skipOccurrence = (eventId) => {
      const year = activeYear;
      const before = (overridesByYr[year] || {})[eventId];
      setOverride(eventId, { skipped: true });
      const { src, when } = occurrenceOf(eventId);
      pushUndo(`Skipped ${logDesc(src ? src.desc : "a date")}${when ? " on " + when : ""}`, () => setOverridesByYr((prev) => {
        const yOvs = { ...prev[year] || {} };
        if (before === void 0) delete yOvs[eventId];
        else yOvs[eventId] = before;
        return { ...prev, [year]: yOvs };
      }));
    };
    const latestYear = yearConfigs.length ? Math.max(...yearConfigs.map((yc) => yc.year)) : activeYear;
    // The "+ Add <year>" pill at the end of the Budget month picker. It used to
    // copy budget targets and stop there, so rolling into next year from the
    // grid in December — the obvious place to do it — silently produced a
    // thinner year than the identically-named button in Settings: no one-time
    // entries, no carried-over occurrence edits, no amount pattern. Same
    // routine for both doors now (src/lib/year-copy.js); only the wording
    // differs, and here it has to fit in a toast.
    // `stay`: add the year without moving to it. Today's year-end prompt uses
    // that, since jumping the whole app to January of a year that hasn't
    // started would make "today" on Today mean 1 January.
    // Adding next year. `keepClone` and `includeTargets` are the rollover
    // sheet's review steps (review §3): which one-time entries to copy, and
    // whether to bring the targets. It is undoable as one step — the year,
    // its copies and its targets go together, back to exactly what was there.
    const addNextYearInline = ({ stay = false, keepClone = null, includeTargets = true }: { stay?: boolean; keepClone?: ((c: any) => boolean) | null; includeTargets?: boolean } = {}) => {
      const y = latestYear + 1;
      if (yearConfigs.find((yc) => yc.year === y)) return;
      let plan = planYearRollforward({ entries, overridesByYr, budgetTargets, fromYear: latestYear, toYear: y, deletedCopyIds });
      if (keepClone) plan = { ...plan, clones: plan.clones.filter(keepClone) };
      if (!includeTargets) plan = { ...plan, targetAdds: {} };
      plan = { ...plan, counts: { ...plan.counts, clones: plan.clones.length, targets: includeTargets ? plan.counts.targets : 0 } };
      const before = { entries, overridesByYr, budgetTargets, yearConfigs, activeYear };
      applyYearRollforward(plan, y, { setEntries, setOverridesByYr, setBudgetTargets });
      setYearConfigs((prev) => [...prev, { year: y, openingBalance: 0 }].sort((a, b) => a.year - b.year));
      if (!stay) {
        setActiveYear(y);
        setBudgetMonth(0);
      }
      logActivity("year", `Added budget year ${y}`);
      pushUndo(`Year ${y} added`, () => {
        setEntries(before.entries);
        setOverridesByYr(before.overridesByYr);
        setBudgetTargets(before.budgetTargets);
        setYearConfigs(before.yearConfigs);
        setActiveYear(before.activeYear);
      });
      const parts = yearRollforwardParts(plan.counts, latestYear);
      toast(parts.length ? `Year ${y} added — ${parts.join(", ")}.` : `Year ${y} added — recurring entries carry forward automatically.`);
    };
    // Putting back the version an activity line saved (review §4.12). A
    // deleted entry comes back as it was, with its id, so the dates recorded
    // against it reattach; an ended one runs on again; an edit is undone
    // like any edit — from this month on, the months behind keep what they
    // were. The first two go on the undo stack; the edit, like every entry
    // edit, does not (restoring the line after it reverses it).
    const restoreEntryVersion = (line) => {
      const ref = line && line.ref;
      const plan = planEntryRestore(entries, ref);
      if (plan.action === "none") {
        toast(plan.reason, "info");
        return plan;
      }
      if (plan.action === "edit") {
        saveEntryEdit(plan.targetId, plan.data);
        toast(`${logDesc(plan.data.desc)} restored from this month on.`);
        return plan;
      }
      const entry = plan.entry;
      const prevVersion = entries.find((e) => String(e.id) === String(entry.id));
      setEntries((prev) => plan.action === "readd"
        ? [...prev.filter((e) => String(e.id) !== String(entry.id)), entry]
        : prev.map((e) => String(e.id) === String(entry.id) ? entry : e));
      logActivity("entry", `Restored ${logDesc(entry.desc)}` + (plan.action === "readd" ? " \u2014 put back after a delete" : " \u2014 runs on as before"), entryRef("restore", entry.id));
      pushUndo(`${logDesc(entry.desc)} restored`, () => {
        setEntries((prev) => prevVersion
          ? prev.map((e) => String(e.id) === String(entry.id) ? prevVersion : e)
          : prev.filter((e) => String(e.id) !== String(entry.id)));
      });
      toast(`${logDesc(entry.desc)} restored.`);
      return plan;
    };
  return { restoreEntryVersion, deleteEntries, addEntry, saveEntryEdit, applyDriftFix, setOverride, clearOverride, markOccurrencesPaid, toggleComplete, skipOccurrence, latestYear, addNextYearInline };
  }
