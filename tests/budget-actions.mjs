// Everything that writes the budget from the main screens
// (src/app/use-budget-actions.ts): add, edit (split at this month), delete /
// end with undo, single-date overrides, mark paid, and rolling into next
// year. These were covered only by clicking through the browser suite; here
// the hook itself runs against in-memory state, so each write can be checked
// field by field — including what it must leave alone.
//
// The clock is pinned to 3 September 2026 (the bundle's Date is a stand-in),
// because "the current month" is what a split and an end date are cut at.
//
//   node tests/budget-actions.mjs
import { loadSrc } from './load-src.mjs';

const NOW = new Date(2026, 8, 3, 12, 0, 0).getTime();
class FakeDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(NOW); }
  static now() { return NOW; }
}
const React = {
  useCallback: (f) => f, useMemo: (f) => f(), useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  useEffect: () => {}, useLayoutEffect: () => {}, useRef: (v) => ({ current: v }), useContext: () => ({}),
  createContext: () => ({ Provider: () => null }), createElement: () => null, Fragment: 'Fragment',
  forwardRef: (f) => f, memo: (f) => f, Component: class {},
};
const toasts = [];
const window = {
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {}, removeEventListener() {},
  dispatchEvent: (ev) => { if (ev.type === 'cf:toast') toasts.push(ev.detail.message); return true; },
};
class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
const { useBudgetActions, logDesc } = loadSrc(['src/app/use-budget-actions.ts'], { React, Date: FakeDate, window, CustomEvent }, { reactAtLoad: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// In-memory state with React's setter semantics (a value or an updater).
function world(init = {}) {
  const s = {
    entries: [], overridesByYr: {}, completed: {}, goals: [], deletedCopyIds: {}, budgetTargets: {},
    yearConfigs: [{ year: 2026, openingBalance: 100000 }], activeYear: 2026, budgetMonth: 8, ...init,
  };
  const set = (k) => (v) => { s[k] = typeof v === 'function' ? v(s[k]) : v; };
  const log = [];
  const undo = [];
  const actions = () => useBudgetActions({
    entries: s.entries, setEntries: set('entries'), overridesByYr: s.overridesByYr, setOverridesByYr: set('overridesByYr'),
    completed: s.completed, setCompleted: set('completed'), setGoals: set('goals'), deletedCopyIds: s.deletedCopyIds, setDeletedCopyIds: set('deletedCopyIds'),
    budgetTargets: s.budgetTargets, setBudgetTargets: set('budgetTargets'), yearConfigs: s.yearConfigs, setYearConfigs: set('yearConfigs'),
    activeYear: s.activeYear, setActiveYear: set('activeYear'), setBudgetMonth: set('budgetMonth'),
    sessionUser: { id: 'u1' }, logActivity: (kind, what, ref) => log.push({ kind, what, ref }), pushUndo: (label, fn) => undo.push({ label, fn }),
  });
  return { s, log, undo, actions };
}
const rent = (x = {}) => ({ id: 'rent', desc: 'Rent', type: 'expense', category: 'Housing', amount: 150000, startDate: '2026-01-01', repeats: true, recurUnit: 'month', recurEvery: 1, recurEnd: null, ...x });

// ── Add ──────────────────────────────────────────────────────────────────────
{
  const w = world();
  const e = w.actions().addEntry({ desc: 'Coffee', type: 'expense', category: 'Food', amount: 450, startDate: '2026-09-03' });
  check('add: the entry is stored with a fresh id and its author', w.s.entries.length === 1 && w.s.entries[0].id === e.id && !!e.id && e.userId === 'u1', J(w.s.entries));
  check('add: the log names it and its signed amount', /Added Coffee — \u2212\$4\.50/.test(w.log[0]?.what || ''), J(w.log));
  check('add: budget targets are not touched', J(w.s.budgetTargets) === '{}');
}

// ── Delete / end ─────────────────────────────────────────────────────────────
{
  const once = { id: 'once', desc: 'Tax refund', type: 'income', category: 'Income', amount: 90000, startDate: '2026-04-30' };
  const future = rent({ id: 'fut', desc: 'Lessons', startDate: '2026-10-01' });
  const copy = { id: 'cp', desc: 'Gift', type: 'expense', category: 'Gifts', amount: 5000, startDate: '2026-12-20', copiedFrom: 'orig-1' };
  const w = world({ entries: [rent(), once, future, copy] });
  const res = w.actions().deleteEntries(['rent', 'once', 'fut', 'cp']);
  const byId = Object.fromEntries(w.s.entries.map((e) => [e.id, e]));
  check('delete: a repeating entry that has run is ended yesterday, not removed', byId.rent && byId.rent.recurEnd === '2026-09-02', J(byId.rent));
  check('delete: a one-time entry is removed', !byId.once);
  check('delete: a repeating entry that has not started is removed', !byId.fut);
  check('delete: the result says which was which', res.expired.length === 1 && res.removed.length === 3 && res.endDate === '2026-09-02', J(res));
  check('delete: a removed copy is remembered so roll-forward does not bring it back', w.s.deletedCopyIds['orig-1'] === true, J(w.s.deletedCopyIds));
  check('delete: ended and deleted are logged differently', w.log.some((l) => /^Ended Rent — last date Sep 2, 2026, earlier dates kept/.test(l.what)) && w.log.some((l) => /^Deleted Tax refund/.test(l.what)), J(w.log));
  check('delete: one undo for the whole batch', w.undo.length === 1 && /4 entries deleted or ended/.test(w.undo[0].label), J(w.undo.map((u) => u.label)));
  w.undo[0].fn();
  const back = Object.fromEntries(w.s.entries.map((e) => [e.id, e]));
  check('undo: every entry is back, exactly as it was', J(back.rent) === J(rent()) && !!back.once && !!back.fut && !!back.cp && w.s.entries.length === 4, J(w.s.entries));
  check('undo: the copy is no longer remembered as deleted', !w.s.deletedCopyIds['orig-1'], J(w.s.deletedCopyIds));
}
{
  const w = world({ entries: [rent()] });
  const r = w.actions().deleteEntries(['nope']);
  check('delete: an unknown id changes nothing and pushes no undo', r.removed.length === 0 && w.s.entries.length === 1 && w.undo.length === 0);
}
{
  const w = world({ entries: [rent()] });
  w.actions().deleteEntries(['rent']);
  check('delete: a single ended entry is labelled "ended"', w.undo[0].label === '"Rent" ended', w.undo[0].label);
}

// The delete dialog's other two choices (review §3).
{
  const once = { id: 'once', desc: 'Tax refund', type: 'income', category: 'Income', amount: 90000, startDate: '2026-04-30' };
  const w = world({ entries: [rent(), once] });
  w.actions().deleteEntries(['rent', 'once'], { endOn: '2026-12-31' });
  const byId = Object.fromEntries(w.s.entries.map((e) => [e.id, e]));
  check('delete endOn: a repeating entry ends on the chosen date', byId.rent && byId.rent.recurEnd === '2026-12-31', J(byId.rent));
  check('delete endOn: a one-time entry in the same batch is still removed', !byId.once);
}
{
  const w = world({ entries: [rent()] });
  w.actions().deleteEntries(['rent'], { endOn: '2025-06-01' });
  check('delete endOn: a date before it starts removes it (nothing before it to keep)', w.s.entries.length === 0, J(w.s.entries));
}
{
  const w = world({ entries: [rent()] });
  const r = w.actions().deleteEntries(['rent'], { everywhere: true });
  check('delete everywhere: a repeating entry that has run is removed outright', w.s.entries.length === 0 && r.removed.length === 1 && r.expired.length === 0, J(r));
  check('delete everywhere: it is logged as deleted', w.log.some((l) => /^Deleted Rent/.test(l.what)), J(w.log));
  w.undo[0].fn();
  check('delete everywhere: undo puts it back exactly', w.s.entries.length === 1 && J(w.s.entries[0]) === J(rent()), J(w.s.entries));
}

// ── Edit (split at this month) ───────────────────────────────────────────────
{
  const w = world({
    entries: [rent()],
    overridesByYr: { 2026: { 'rent-2026-2-1': { actualAmount: 150500 }, 'rent-2026-9-1': { amount: 160000 } } },
    completed: { 'rent-2026-2-1': true, 'rent-2026-9-1': true },
    goals: [{ id: 'g', entryId: 'rent' }],
  });
  w.actions().saveEntryEdit('rent', rent({ amount: 165000 }));
  const [old, next] = w.s.entries;
  check('edit: a repeating entry with history is split', w.s.entries.length === 2 && old.id === 'rent' && next.id !== 'rent', J(w.s.entries));
  check('edit: the old half keeps its amount and ends before this month', old.amount === 150000 && old.recurEnd && old.recurEnd < '2026-09-01', J(old));
  check('edit: the new half carries the new amount from this month', next.amount === 165000 && next.startDate >= '2026-09-01', J(next));
  const ov = w.s.overridesByYr[2026];
  check('edit: a past override stays with the old half', !!ov['rent-2026-2-1'], J(Object.keys(ov)));
  check('edit: a future override follows the new half', !ov['rent-2026-9-1'] && !!ov[`${next.id}-2026-9-1`], J(Object.keys(ov)));
  check('edit: paid marks move the same way', w.s.completed['rent-2026-2-1'] && w.s.completed[`${next.id}-2026-9-1`] && !w.s.completed['rent-2026-9-1'], J(w.s.completed));
  check('edit: a goal linked to the entry follows the new half', w.s.goals[0].entryId === next.id, J(w.s.goals));
  check('edit: the log names the price change', /Edited Rent — \$1,500\.00 → \$1,650\.00/.test(w.log[0]?.what || ''), J(w.log));
}
{
  const w = world({ entries: [rent({ startDate: '2026-09-01' })] });
  w.actions().saveEntryEdit('rent', rent({ startDate: '2026-09-01', desc: 'Rent (new place)' }));
  check('edit: an entry with no history is edited in place', w.s.entries.length === 1 && w.s.entries[0].id === 'rent' && w.s.entries[0].desc === 'Rent (new place)', J(w.s.entries));
  check('edit: a rename is logged as one', /renamed to Rent \(new place\)/.test(w.log[0]?.what || ''), J(w.log));
}

// "From when?" (review §3)
{
  const w = world({ entries: [rent()] });
  w.actions().saveEntryEdit('rent', { ...rent({ amount: 165000 }), _applyFrom: 'all' });
  check('edit from all time: applied in place, every past month changes', w.s.entries.length === 1 && w.s.entries[0].amount === 165000 && !w.s.entries[0].recurEnd, J(w.s.entries));
  check('edit from all time: the choice is never stored on the entry', !('_applyFrom' in w.s.entries[0]), J(w.s.entries[0]));
}
{
  const w = world({ entries: [rent()] });
  w.actions().saveEntryEdit('rent', { ...rent({ amount: 165000 }), _applyFrom: '2026-05-01' });
  const [old, next] = w.s.entries;
  check('edit from a month: splits at that month, not this one', old && old.recurEnd === '2026-04-30' && next && next.startDate === '2026-05-01' && next.amount === 165000, J(w.s.entries));
  check('edit from a month: the choice is never stored on either half', !('_applyFrom' in old) && !('_applyFrom' in next));
}
{
  const w = world({ entries: [rent()] });
  w.actions().saveEntryEdit('rent', { ...rent({ amount: 165000 }), _applyFrom: '2026-12-01' });
  const [old, next] = w.s.entries;
  check('edit from a later month: the old amount runs until then', old.recurEnd === '2026-11-30' && next.startDate === '2026-12-01', J(w.s.entries));
}

// ── Drift fix ────────────────────────────────────────────────────────────────
{
  const w = world({ entries: [rent()] });
  w.actions().applyDriftFix({ entryId: 'rent', suggested: 155000 });
  check('drift fix: goes through the split, so past months keep their amount', w.s.entries.length === 2 && w.s.entries[0].amount === 150000 && w.s.entries[1].amount === 155000, J(w.s.entries));
  check('drift fix: says so', toasts.some((t) => /Rent updated to \$1,550\.00 from this month on/.test(t)), J(toasts));
  const w2 = world({ entries: [rent()] });
  w2.actions().applyDriftFix({ entryId: 'rent', suggested: NaN });
  check('drift fix: a non-number suggestion changes nothing', w2.s.entries.length === 1 && w2.s.entries[0].amount === 150000);
}

// ── Single dates ─────────────────────────────────────────────────────────────
{
  const w = world({ entries: [rent()] });
  w.actions().setOverride('rent-2026-9-1', { amount: 140000 });
  const o = w.s.overridesByYr[2026]['rent-2026-9-1'];
  check('override: stored on the active year with who and when', o.amount === 140000 && o._by === 'u1' && !!o._savedAt, J(o));
  check('override: logged with the date and amount', /Changed Rent on Oct 1 — \$1,400\.00/.test(w.log[0]?.what || ''), J(w.log));
  w.actions().setOverride('rent-2026-9-1', { skipped: true });
  const o2 = w.s.overridesByYr[2026]['rent-2026-9-1'];
  check('override: a second edit merges and keeps history', o2.amount === 140000 && o2.skipped === true && o2._history.length === 2, J(o2));
  check('override: a skip is logged as one', /^Skipped Rent on Oct 1/.test(w.log[1]?.what || ''), J(w.log));
  w.actions().clearOverride('rent-2026-9-1');
  check('override: clearing removes it', !w.s.overridesByYr[2026]['rent-2026-9-1']);
  check('override: and is logged as reverted', /Reverted Rent on Oct 1 to its usual value/.test(w.log[2]?.what || ''), J(w.log));
}
{
  const w = world({ entries: [{ ...rent(), id: 'a-b' }] });
  w.actions().setOverride('a-b-2026-9-1', { amount: 1 });
  check('override: an entry id containing a dash is still named in the log', /Changed Rent on Oct 1/.test(w.log[0]?.what || ''), J(w.log));
}

// ── Paid ─────────────────────────────────────────────────────────────────────
{
  const w = world();
  const a = w.actions();
  a.markOccurrencesPaid(['x-2026-8-1', 'y-2026-8-2']);
  check('paid: marks several at once', w.s.completed['x-2026-8-1'] && w.s.completed['y-2026-8-2']);
  a.toggleComplete('x-2026-8-1');
  check('paid: toggling clears one', !w.s.completed['x-2026-8-1'] && w.s.completed['y-2026-8-2']);
  a.toggleComplete('x-2026-8-1');
  check('paid: and sets it again', w.s.completed['x-2026-8-1'] === true);
  a.markOccurrencesPaid([]);
  a.markOccurrencesPaid(null);
  check('paid: nothing to mark is a no-op', Object.keys(w.s.completed).length === 2);
}

// Undo for paid and skip (review §3).
{
  const w = world({ entries: [rent()], completed: { 'other-2026-8-9': true } });
  w.actions().toggleComplete('rent-2026-8-1');
  check('paid undo: ticking one pushes an undo that names it', w.undo.length === 1 && w.undo[0].label === 'Rent marked paid', J(w.undo.map((u) => u.label)));
  w.s.completed['rent-2026-9-1'] = true;          // another tick made since
  w.undo[0].fn();
  check('paid undo: puts back only that mark', !w.s.completed['rent-2026-8-1'] && w.s.completed['rent-2026-9-1'] && w.s.completed['other-2026-8-9'], J(w.s.completed));
  w.actions().toggleComplete('other-2026-8-9');
  check('paid undo: un-ticking is undoable too', /marked unpaid/.test(w.undo[1].label), J(w.undo.map((u) => u.label)));
  w.undo[1].fn();
  check('paid undo: and comes back paid', w.s.completed['other-2026-8-9'] === true);
  w.actions().markOccurrencesPaid(['a-2026-1-1', 'b-2026-1-2']);
  w.undo[2].fn();
  check('paid undo: a bulk mark undoes as one', !w.s.completed['a-2026-1-1'] && !w.s.completed['b-2026-1-2'] && w.undo[2].label === '2 marked paid', J(w.s.completed));
}
{
  const w = world({ entries: [rent()], overridesByYr: { 2026: { 'rent-2026-9-1': { amount: 160000 } } } });
  w.actions().skipOccurrence('rent-2026-9-1');
  check('skip: the date is skipped', w.s.overridesByYr[2026]['rent-2026-9-1'].skipped === true);
  w.undo[0].fn();
  check('skip undo: the earlier override comes back exactly, amount and all', J(w.s.overridesByYr[2026]['rent-2026-9-1']) === J({ amount: 160000 }), J(w.s.overridesByYr[2026]));
  w.actions().skipOccurrence('rent-2026-10-1');
  w.undo[1].fn();
  check('skip undo: a date with no earlier override is left with none', !('rent-2026-10-1' in w.s.overridesByYr[2026]), J(w.s.overridesByYr[2026]));
}

// ── Next year ────────────────────────────────────────────────────────────────
{
  const once = { id: 'once', desc: 'Insurance', type: 'expense', category: 'Insurance', amount: 80000, startDate: '2026-11-15' };
  const w = world({ entries: [rent(), once], budgetTargets: { 2026: { Housing: [150000] } } });
  w.actions().addNextYearInline({ stay: true });
  check('next year: the year is added after the last one', w.s.yearConfigs.map((y) => y.year).join() === '2026,2027', J(w.s.yearConfigs));
  check('next year: "stay" leaves the active year and month alone', w.s.activeYear === 2026 && w.s.budgetMonth === 8);
  check('next year: a one-time entry is copied into it', w.s.entries.some((e) => e.copiedFrom === 'once' && e.startDate.startsWith('2027')), J(w.s.entries));
  check('next year: a repeating entry is not duplicated', w.s.entries.filter((e) => e.desc === 'Rent').length === 1, J(w.s.entries.map((e) => e.desc)));
  check('next year: says what it carried', toasts.some((t) => /^Year 2027 added/.test(t)), J(toasts));
  w.actions().addNextYearInline({ stay: true });
  check('next year: adding again goes one further, never a duplicate year', w.s.yearConfigs.map((y) => y.year).join() === '2026,2027,2028', J(w.s.yearConfigs));
  const w2 = world({ entries: [rent()] });
  w2.actions().addNextYearInline({ type: 'click' });
  check('next year: from the month picker (an event argument) it moves to January of the new year', w2.s.activeYear === 2027 && w2.s.budgetMonth === 0, J([w2.s.activeYear, w2.s.budgetMonth]));
}

// The rollover sheet's choices, and undo (review §3).
{
  const once = { id: 'once', desc: 'Insurance', type: 'expense', category: 'Insurance', amount: 80000, startDate: '2026-11-15' };
  const gift = { id: 'gift', desc: 'Gift', type: 'expense', category: 'Gifts', amount: 5000, startDate: '2026-12-20' };
  const tg = { '2026:0': { Housing: 150000 } };
  const w = world({ entries: [rent(), once, gift], budgetTargets: tg });
  const before = J({ e: w.s.entries, t: w.s.budgetTargets, y: w.s.yearConfigs });
  w.actions().addNextYearInline({ stay: true, keepClone: (c) => c.copiedFrom === 'once', includeTargets: false });
  check('rollover: only the one-offs kept in review are copied', w.s.entries.some((e) => e.copiedFrom === 'once') && !w.s.entries.some((e) => e.copiedFrom === 'gift'), J(w.s.entries.map((e) => e.copiedFrom || e.id)));
  check('rollover: targets left behind when unticked', !w.s.budgetTargets['2027:0'], J(w.s.budgetTargets));
  check('rollover: one undo for the whole roll-forward', w.undo.length === 1 && w.undo[0].label === 'Year 2027 added', J(w.undo.map((u) => u.label)));
  w.undo[0].fn();
  check('rollover undo: the year, its copies and its targets all go', J({ e: w.s.entries, t: w.s.budgetTargets, y: w.s.yearConfigs }) === before);
  const w2 = world({ entries: [rent()], budgetTargets: tg });
  w2.actions().addNextYearInline({ stay: true });
  check('rollover: targets come by default', !!w2.s.budgetTargets['2027:0'], J(w2.s.budgetTargets));
}

// ── Wording ──────────────────────────────────────────────────────────────────
check('logDesc: a long description is cut with an ellipsis', logDesc('x'.repeat(60)).length === 40 && logDesc('x'.repeat(60)).endsWith('\u2026'));
check('logDesc: an empty one reads "Entry"', logDesc('  ') === 'Entry' && logDesc(null) === 'Entry');

// ── Restore from Activity (review §4.12) ─────────────────────────────────────
{
  // Delete a one-time entry, then restore it from the log line.
  const once = { id: 'once', desc: 'Tax refund', type: 'income', category: 'Income', amount: 90000, startDate: '2026-04-30', notes: null };
  const w = world({ entries: [once] });
  w.actions().deleteEntries(['once']);
  const line = w.log.find((l) => /Deleted/.test(l.what));
  check('history: a delete line carries the entry it removed', line && line.ref && line.ref.op === 'delete' && line.ref.entryId === 'once' && line.ref.snap.amount === 90000, J(line));
  check('history: nulls are stripped from the saved version', line && !('notes' in line.ref.snap), J(line && line.ref));
  w.actions().restoreEntryVersion(line);
  check('history: restoring a delete puts the entry back with its id', w.s.entries.length === 1 && w.s.entries[0].id === 'once' && w.s.entries[0].amount === 90000, J(w.s.entries));
  check('history: the restore is logged', w.log.some((l) => /Restored Tax refund/.test(l.what) && l.ref && l.ref.op === 'restore'), J(w.log));
  const u = w.undo[w.undo.length - 1];
  u.fn();
  check('history: undoing the restore removes it again', w.s.entries.length === 0, J(w.s.entries));
  w.actions().restoreEntryVersion(line);
  const before = w.s.entries.length;
  w.actions().restoreEntryVersion(line);
  check('history: restoring twice does not duplicate', w.s.entries.length === before && before === 1, J(w.s.entries));
}
{
  // End a repeating entry, then let it run on.
  const w = world({ entries: [rent()] });
  w.actions().deleteEntries(['rent']);
  const line = w.log.find((l) => /Ended/.test(l.what));
  check('history: an end line carries the entry before it ended', line && line.ref && line.ref.op === 'end' && !line.ref.snap.recurEnd, J(line));
  w.actions().restoreEntryVersion(line);
  check('history: restoring an end takes the end date off', w.s.entries.length === 1 && !w.s.entries[0].recurEnd, J(w.s.entries));
}
{
  // Edit the amount from this month on, then restore the earlier version.
  const w = world({ entries: [rent()] });
  w.actions().saveEntryEdit('rent', { ...rent(), amount: 160000 });
  const line = w.log.find((l) => /Edited/.test(l.what));
  const newSeg = w.s.entries.find((e) => e.amount === 160000);
  check('history: an edit line points at the entry as it is now (the new segment)', line && line.ref && line.ref.op === 'edit' && newSeg && line.ref.entryId === newSeg.id && line.ref.snap.amount === 150000, J({ line, entries: w.s.entries }));
  w.actions().restoreEntryVersion(line);
  const live = w.s.entries.filter((e) => !e.recurEnd || e.recurEnd >= '2026-09-03');
  check('history: restoring an edit brings the old amount back from this month on', live.length === 1 && live[0].amount === 150000, J(w.s.entries));
  const past = w.s.entries.find((e) => e.id === 'rent');
  check('history: months before the restore keep their history', past && past.recurEnd && past.amount === 150000, J(w.s.entries));
}
{
  // An add line has nothing to restore; a restore of a deleted-then-edited entry explains itself.
  const w = world();
  w.actions().addEntry({ desc: 'Coffee', type: 'expense', category: 'Food', amount: 450, startDate: '2026-09-03' });
  const line = w.log[0];
  check('history: an add line carries the entry id, no saved version', line.ref && line.ref.op === 'add' && !line.ref.snap && line.ref.entryId === w.s.entries[0].id, J(line));
  const plan = w.actions().restoreEntryVersion(line);
  check('history: restoring an add does nothing and says why', plan.action === 'none' && toasts.length > 0 && w.s.entries.length === 1);
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
