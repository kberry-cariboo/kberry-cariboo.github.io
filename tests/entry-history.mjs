// Entry history with restore (src/lib/entry-history.ts, review §4.12): the
// ref an activity line carries, and the plan for putting a version back.
// The writes themselves are checked in tests/budget-actions.mjs.
//
//   node tests/entry-history.mjs
import { loadSrc } from './load-src.mjs';

const { entryRef, planEntryRestore, stripNulls } = loadSrc(['src/lib/entry-history.ts'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const rent = (x = {}) => ({ id: 'rent', desc: 'Rent', type: 'expense', category: 'Housing', amount: 150000, startDate: '2026-01-01', repeats: true, recurUnit: 'month', recurEvery: 1, ...x });

check('strip: nulls and undefined go, nested too', J(stripNulls({ a: 1, b: null, c: { d: null, e: [1, null, { f: null }] } })) === J({ a: 1, c: { e: [1, null, {}] } }));
check('ref: no snap for an add', J(entryRef('add', 'x')) === J({ entryId: 'x', op: 'add' }));
check('ref: the snap is a copy without nulls', J(entryRef('edit', 'x', { id: 'x', recurEnd: null, amount: 5 })) === J({ entryId: 'x', op: 'edit', snap: { id: 'x', amount: 5 } }));

check('plan: no ref', planEntryRestore([], null).action === 'none');
check('plan: no snap', planEntryRestore([], { entryId: 'x', op: 'add' }).action === 'none');
let p = planEntryRestore([], entryRef('delete', 'rent', rent()));
check('plan: a deleted entry is re-added', p.action === 'readd' && p.entry.id === 'rent');
p = planEntryRestore([rent()], entryRef('delete', 'rent', rent()));
check('plan: a deleted entry that is already back', p.action === 'none' && /already back/.test(p.reason));
p = planEntryRestore([rent({ recurEnd: '2026-09-02' })], entryRef('end', 'rent', rent()));
check('plan: an ended entry runs on (end removed)', p.action === 'unend' && !('recurEnd' in p.entry), J(p));
p = planEntryRestore([rent({ recurEnd: '2026-09-02' })], entryRef('end', 'rent', rent({ recurEnd: '2027-06-30' })));
check('plan: an entry that had its own end gets that end back', p.action === 'unend' && p.entry.recurEnd === '2027-06-30', J(p));
p = planEntryRestore([rent()], entryRef('end', 'rent', rent()));
check('plan: an end already undone', p.action === 'none');
p = planEntryRestore([], entryRef('end', 'rent', rent()));
check('plan: an ended entry since removed is re-added', p.action === 'readd');
const seg = rent({ id: 'seg2', amount: 160000, desc: 'Rent (new)', startDate: '2026-09-01', notes: 'raised' });
p = planEntryRestore([rent({ recurEnd: '2026-08-31' }), seg], entryRef('edit', 'seg2', rent({ notes: undefined })));
check('plan: an edit restores onto the current segment', p.action === 'edit' && p.targetId === 'seg2' && p.data.amount === 150000 && p.data.desc === 'Rent', J(p));
check('plan: a field the old version did not have is removed', p.action === 'edit' && !('notes' in p.data), J(p));
check('plan: the current dates are kept', p.action === 'edit' && p.data.startDate === '2026-09-01' && p.data.id === 'seg2', J(p));
p = planEntryRestore([rent()], entryRef('edit', 'rent', rent()));
check('plan: an edit that already matches', p.action === 'none' && /already matches/.test(p.reason));
p = planEntryRestore([], entryRef('edit', 'seg2', rent()));
check('plan: an edited entry since deleted says to restore the delete first', p.action === 'none' && /deleted/.test(p.reason));
check('plan: ids compare as strings (old numeric ids)', planEntryRestore([rent({ id: 17 })], entryRef('delete', '17', rent({ id: '17' }))).action === 'none');

check('snap: only stored fields, "" ends and accounts dropped', J(entryRef('end', 'x', { id: 'x', desc: 'A', amount: 5, recurEnd: '', accountId: '', goalId: 'g', importedFrom: 'f.csv', userId: 'u1', transferDirection: 'sideways' }).snap) === J({ id: 'x', desc: 'A', amount: 5 }));
check('plan: "" and absent are the same (no false change)', planEntryRestore([rent({ accountId: '', notes: '' })], entryRef('edit', 'rent', rent())).action === 'none');

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) process.exit(1);
