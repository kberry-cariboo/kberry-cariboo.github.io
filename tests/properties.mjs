// Property-based tests (fast-check): rules that must hold for any entry, not
// only the handful the example suites spell out.
//
//   node tests/properties.mjs                 # 200 cases a property
//   CF_PROP_RUNS=2000 node tests/properties.mjs
//   CF_PROP_SEED=1234 node tests/properties.mjs   # replay a failure
//
// fast-check 5's assert is async, so each property is awaited in turn.
// A failure prints the smallest input fast-check could shrink it to, and the
// seed to replay it with.
import * as fc from 'fast-check';
import { loadSrc } from './load-src.mjs';

const store = new Map();
const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const noHook = () => { throw new Error('these modules must not need React'); };
const {
  expandEntries, splitEntryEditFromCurrentMonth, expireDateForDelete, localDateStr,
  planYearRollforward, mergeField, canonical,
} = loadSrc(['src/lib/dates.ts', 'src/lib/year-copy.ts', 'src/lib/sync-merge.ts'],
  { React: new Proxy({}, { get: () => noHook }), localStorage, window: { matchMedia: () => ({ matches: false }) } });

const RUNS = +(process.env.CF_PROP_RUNS || 200);
const SEED = process.env.CF_PROP_SEED ? +process.env.CF_PROP_SEED : undefined;
const results = [];
async function prop(name, arb, pred) {
  try {
    await fc.assert(fc.property(arb, (v) => !!pred(v)), { numRuns: RUNS, seed: SEED });
    results.push({ name, ok: true });
    console.log('PASS ' + name);
  } catch (e) {
    results.push({ name, ok: false });
    console.log('FAIL ' + name + '\n  ↳ ' + String(e && e.message || e).split('\n').slice(0, 8).join('\n    '));
  }
}

// ── Generators ──────────────────────────────────────────────────────────────
const YEARS = [2025, 2026, 2027, 2028];
const pad = (n) => String(n).padStart(2, '0');
const dateArb = (lo = 2024, hi = 2029) => fc.record({
  y: fc.integer({ min: lo, max: hi }), m: fc.integer({ min: 1, max: 12 }), d: fc.integer({ min: 1, max: 31 }),
}).map(({ y, m, d }) => {
  const last = new Date(y, m, 0).getDate();
  return `${y}-${pad(m)}-${pad(Math.min(d, last))}`;
});
const unitArb = fc.constantFrom('day', 'week', 'month', 'semimonth', 'monthend', 'year');
let nextId = 1;
const entryArb = fc.record({
  desc: fc.constantFrom('Rent', 'Phone', 'Hydro', 'Pay', 'Gym', 'Insurance'),
  type: fc.constantFrom('expense', 'income'),
  amount: fc.integer({ min: 1, max: 500000 }),
  repeats: fc.boolean(),
  recurEvery: fc.integer({ min: 1, max: 4 }),
  recurUnit: unitArb,
  startDate: dateArb(2024, 2028),
  endIn: fc.option(fc.integer({ min: 0, max: 1500 }), { nil: null }),
}).map(({ endIn, ...e }) => {
  let recurEnd = '';
  if (e.repeats && endIn != null) {
    const d = new Date(e.startDate + 'T00:00:00');
    d.setDate(d.getDate() + endIn);
    recurEnd = localDateStr(d);
  }
  return { id: 'p' + nextId++, category: 'Bills', recurDays: [], notes: '', ...e, recurEnd };
});
const nowArb = dateArb(2025, 2028).map((s) => new Date(s + 'T12:00:00'));

const occurrences = (entries, years = YEARS) => years.flatMap((y) => expandEntries(entries, y, {}));
const dayKey = (ev) => `${localDateStr(ev.date)} ${ev.type} ${ev.amount} ${ev.desc}`;
const multiset = (evs) => evs.map(dayKey).sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Expansion ───────────────────────────────────────────────────────────────
await prop('expansion: every occurrence falls in its year, on or after the start and on or before the end',
  fc.tuple(entryArb, fc.constantFrom(...YEARS)), ([e, y]) => expandEntries([e], y, {}).every((ev) => {
    const s = localDateStr(ev.date);
    return ev.date.getFullYear() === y && s >= e.startDate && (!e.recurEnd || s <= e.recurEnd) && (e.repeats || s === e.startDate);
  }));

await prop('expansion: occurrence ids are unique and say which entry, year, month and day they are',
  fc.tuple(fc.array(entryArb, { minLength: 1, maxLength: 4 }), fc.constantFrom(...YEARS)), ([es, y]) => {
    const evs = expandEntries(es, y, {});
    const ids = evs.map((ev) => ev.id);
    return new Set(ids).size === ids.length
      && evs.every((ev) => ev.id === `${ev.entryId}-${y}-${ev.date.getMonth()}-${ev.date.getDate()}`);
  });

await prop('expansion: a list of entries expands to the union of each expanded alone',
  fc.tuple(fc.array(entryArb, { minLength: 1, maxLength: 5 }), fc.constantFrom(...YEARS)), ([es, y]) =>
    same(multiset(expandEntries(es, y, {})), multiset(es.flatMap((e) => expandEntries([e], y, {})))));

await prop('expansion: a one-time entry happens exactly once, in its own year',
  entryArb.map((e) => ({ ...e, repeats: false, recurEnd: '' })), (e) =>
    occurrences([e], [2024, 2025, 2026, 2027, 2028, 2029]).length === 1);

await prop('expansion: a skipped occurrence is the only one that disappears',
  fc.tuple(entryArb.map((e) => ({ ...e, repeats: true })), fc.constantFrom(...YEARS), fc.nat()), ([e, y, pick]) => {
    const all = expandEntries([e], y, {});
    if (!all.length) return true;
    const gone = all[pick % all.length];
    const after = expandEntries([e], y, { [gone.id]: { skipped: true } });
    return after.length === all.length - 1 && !after.some((ev) => ev.id === gone.id);
  });

// ── Editing from this month on ─────────────────────────────────────────────
// Changing a repeating entry's amount (or what it is) must never rewrite a
// month already behind you, and must change everything from the split on.
const editArb = fc.record({ amount: fc.integer({ min: 1, max: 500000 }), desc: fc.constantFrom('Rent', 'Rent (new)', 'Phone') });
await prop('edit from this month: no occurrence before the split changes',
  fc.tuple(entryArb.map((e) => ({ ...e, repeats: true })), editArb, nowArb), ([e, patch, now]) => {
    const data = { ...e, ...patch };
    const r = splitEntryEditFromCurrentMonth([e], e.id, data, now);
    const cut = r.splitDate || localDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
    if (!r.newId) {
      // Applied in place only when nothing that happened before is affected,
      // or when there is no future to split off: the entry ended before this
      // month, or has no date left from it on. Editing one of those is
      // editing a record, as asked.
      const pastBefore = occurrences([e]).filter((ev) => localDateStr(ev.date) < cut);
      const pastAfter = occurrences(r.entries).filter((ev) => localDateStr(ev.date) < cut);
      const ahead = [];
      for (let y = +cut.slice(0, 4); y <= +cut.slice(0, 4) + 10; y++) ahead.push(y);
      const noFuture = !occurrences([data], ahead).some((ev) => localDateStr(ev.date) >= cut);
      return same(multiset(pastBefore), multiset(pastAfter)) || (e.recurEnd && e.recurEnd < cut) || noFuture;
    }
    const before = occurrences([e]).filter((ev) => localDateStr(ev.date) < cut);
    const after = occurrences(r.entries).filter((ev) => localDateStr(ev.date) < cut);
    return same(multiset(before), multiset(after));
  });

await prop('edit from this month: every occurrence from the split on is the edited one',
  fc.tuple(entryArb.map((e) => ({ ...e, repeats: true })), editArb, nowArb), ([e, patch, now]) => {
    const data = { ...e, ...patch };
    const r = splitEntryEditFromCurrentMonth([e], e.id, data, now);
    if (!r.newId) return true;
    return occurrences(r.entries).filter((ev) => localDateStr(ev.date) >= r.splitDate)
      .every((ev) => ev.entryId === r.newId && ev.amount === data.amount && ev.desc === data.desc);
  });

await prop('edit "all dates": the entry is replaced in place, with no new entry',
  fc.tuple(entryArb, editArb, nowArb), ([e, patch, now]) => {
    const r = splitEntryEditFromCurrentMonth([e], e.id, { ...e, ...patch }, now, 'all');
    return r.newId === null && r.entries.length === 1 && r.entries[0].amount === patch.amount;
  });

// ── Deleting a repeating entry ──────────────────────────────────────────────
await prop('delete: ending a repeating entry keeps every day before today and nothing from today on',
  fc.tuple(entryArb.map((e) => ({ ...e, repeats: true })), nowArb), ([e, now]) => {
    const end = expireDateForDelete(e, now);
    const today = localDateStr(now);
    const before = occurrences([e], [2024, ...YEARS, 2029]);
    if (end === null) {
      // Removed outright: only when nothing happened before today, or it had
      // already ended.
      return !before.some((ev) => localDateStr(ev.date) < today) || (e.recurEnd && e.recurEnd < today);
    }
    const after = occurrences([{ ...e, recurEnd: end }], [2024, ...YEARS, 2029]);
    return end < today
      && same(multiset(before.filter((ev) => localDateStr(ev.date) < today)), multiset(after))
      && after.length > 0;
  });

// ── Copying a year forward ──────────────────────────────────────────────────
function roll(state, fromYear, toYear) {
  const plan = planYearRollforward({ entries: state.entries, overridesByYr: state.overridesByYr, budgetTargets: state.budgetTargets, fromYear, toYear, deletedCopyIds: {} });
  const entries = [...state.entries.map((e) => { const u = plan.updates.find((x) => x.id === e.id); return u ? { ...e, ...u.patch } : e; }), ...plan.clones];
  const ovAdds = { ...plan.overrideAdds, ...plan.amountAdds };
  const overridesByYr = { ...state.overridesByYr, [toYear]: { ...(state.overridesByYr[toYear] || {}), ...ovAdds } };
  const budgetTargets = { ...state.budgetTargets, ...plan.targetAdds };
  return { plan, state: { entries, overridesByYr, budgetTargets } };
}
const targetsArb = fc.dictionary(fc.constantFrom('2026:0', '2026:3', '2026:11', '2027:3'),
  fc.dictionary(fc.constantFrom('Food', 'Fun', 'Bills'), fc.integer({ min: 0, max: 100000 })));
const rollArb = fc.record({
  entries: fc.array(entryArb.map((e) => ({ ...e, startDate: '2026' + e.startDate.slice(4) })), { maxLength: 5 }),
  budgetTargets: targetsArb,
  amounts: fc.array(fc.tuple(fc.nat(), fc.integer({ min: 1, max: 400000 })), { maxLength: 3 }),
}).map(({ entries, budgetTargets, amounts }) => {
  const evs = expandEntries(entries, 2026, {});
  const ovs = {};
  amounts.forEach(([i, a]) => { if (evs.length) ovs[evs[i % evs.length].id] = { amount: a }; });
  return { entries, budgetTargets, overridesByYr: { 2026: ovs } };
});

await prop('copy year forward: running it a second time finds nothing to do',
  rollArb, (state) => {
    const once = roll(state, 2026, 2027);
    const twice = roll(once.state, 2026, 2027);
    return !twice.plan.changed && same(canonical(twice.state), canonical(once.state));
  });

await prop('copy year forward: an envelope already set in the new year is never replaced',
  rollArb, (state) => {
    const { state: out } = roll(state, 2026, 2027);
    return Object.entries(state.budgetTargets).filter(([k]) => k.startsWith('2027:'))
      .every(([k, cats]) => Object.entries(cats).every(([c, v]) => out.budgetTargets[k][c] === v));
  });

await prop('copy year forward: the source year is not touched',
  rollArb, (state) => {
    const { state: out } = roll(state, 2026, 2027);
    return same(multiset(expandEntries(state.entries, 2026, state.overridesByYr[2026])), multiset(expandEntries(out.entries, 2026, out.overridesByYr[2026])))
      && same(canonical(state.overridesByYr[2026]), canonical(out.overridesByYr[2026]));
  });

// ── Merging two devices' edits ──────────────────────────────────────────────
// Each side starts from `base` and changes, adds or deletes some rows.
const rowArb = (id) => fc.record({ amount: fc.integer({ min: 1, max: 9999 }), desc: fc.constantFrom('A', 'B', 'C') }).map((r) => ({ id, type: 'expense', category: 'Bills', startDate: '2026-01-01', ...r }));
const editsArb = (base) => fc.array(fc.oneof(
  fc.record({ op: fc.constant('edit'), i: fc.nat(), row: rowArb('x') }),
  fc.record({ op: fc.constant('del'), i: fc.nat() }),
  fc.record({ op: fc.constant('add'), row: rowArb('x') }),
), { maxLength: 4 });
const applyEdits = (base, edits, side) => {
  let rows = base.map((r) => ({ ...r }));
  edits.forEach((ed, n) => {
    if (ed.op === 'add') rows.push({ ...ed.row, id: `${side}${n}` });
    else if (!rows.length) return;
    else if (ed.op === 'del') rows.splice(ed.i % rows.length, 1);
    else { const k = ed.i % rows.length; rows[k] = { ...ed.row, id: rows[k].id }; }
  });
  return rows;
};
const mergeArb = fc.array(rowArb('b'), { maxLength: 5 })
  .map((rows) => rows.map((r, i) => ({ ...r, id: 'b' + i })))
  .chain((base) => fc.record({ base: fc.constant(base), a: editsArb(base), b: editsArb(base) }))
  .map(({ base, a, b }) => ({ base, local: applyEdits(base, a, 'L'), remote: applyEdits(base, b, 'R') }));
const byId = (rows) => JSON.stringify(canonical([...rows].sort((x, y) => String(x.id).localeCompare(String(y.id)))));

await prop('merge: the same rows survive whichever device merges first',
  mergeArb, ({ base, local, remote }) => {
    const here = mergeField('entries', base, local, remote, 'local');
    const there = mergeField('entries', base, remote, local, 'remote');
    return byId(here.value) === byId(there.value) && same([...here.clashes].sort(), [...there.clashes].sort());
  });

await prop('merge: with no clash, every add, delete and edit from either side is kept',
  mergeArb, ({ base, local, remote }) => {
    const r = mergeField('entries', base, local, remote);
    if (r.clashes.length) return true;
    const out = new Map(r.value.map((x) => [x.id, JSON.stringify(canonical(x))]));
    const enc = (x) => JSON.stringify(canonical(x));
    const find = (rows, id) => rows.find((x) => x.id === id);
    const baseIds = new Set(base.map((x) => x.id));
    const added = [...local, ...remote].filter((x) => !baseIds.has(x.id)).every((x) => out.get(x.id) === enc(x));
    const ok = base.every((row) => {
      const l = find(local, row.id), m = find(remote, row.id);
      if (!l || !m) return !out.has(row.id) || (l && enc(l) !== enc(row)) || (m && enc(m) !== enc(row));
      if (enc(l) !== enc(row)) return out.get(row.id) === enc(l);
      return out.get(row.id) === enc(m);
    });
    return added && ok;
  });

await prop('merge: merging a side with itself (nothing changed elsewhere) gives that side back',
  mergeArb, ({ base, local }) => byId(mergeField('entries', base, local, base).value) === byId(local)
    && byId(mergeField('entries', base, base, local).value) === byId(local));

await prop('merge: both sides making the same change is not a clash',
  mergeArb, ({ base, local }) => mergeField('entries', base, local, local).clashes.length === 0
    && byId(mergeField('entries', base, local, local).value) === byId(local));

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
