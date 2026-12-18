// The date field in the app's own format, and the on-screen amount keypad
// (review §2.5): src/lib/date-field.ts and keypadInsert in amount-expr.ts.
//
//   node tests/date-field.mjs
import { loadSrc } from './load-src.mjs';

const D = loadSrc(['src/lib/date-field.ts'], {});
const A = loadSrc(['src/lib/amount-expr.ts'], {});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// ── The locale's pattern ─────────────────────────────────────────────────────
check('en-CA is year-month-day with dashes', J(D.datePattern('en-CA')) === J({ order: ['y', 'm', 'd'], sep: '-', placeholder: 'yyyy-mm-dd' }), J(D.datePattern('en-CA')));
check('de-DE is day.month.year', J(D.datePattern('de-DE').order) === J(['d', 'm', 'y']) && D.datePattern('de-DE').sep === '.', J(D.datePattern('de-DE')));
check('fr-FR is day/month/year', D.datePattern('fr-FR').placeholder === 'dd/mm/yyyy', J(D.datePattern('fr-FR')));
check('en-US is month/day/year', D.datePattern('en-US').placeholder === 'mm/dd/yyyy', J(D.datePattern('en-US')));
check('an unknown locale falls back to ISO', D.datePattern('xx-bogus-tag-!!').placeholder.length === 10);

// ── Formatting ───────────────────────────────────────────────────────────────
check('format: en-CA shows ISO', D.formatDateField('2026-09-03', 'en-CA') === '2026-09-03');
check('format: de-DE', D.formatDateField('2026-09-03', 'de-DE') === '03.09.2026');
check('format: fr-FR', D.formatDateField('2026-09-03', 'fr-FR') === '03/09/2026');
check('format: nothing for a non-date', D.formatDateField('', 'en-CA') === '' && D.formatDateField('Sep 3', 'en-CA') === '');

// ── Parsing ──────────────────────────────────────────────────────────────────
const P = (s, l) => D.parseDateField(s, l);
check('parse: the locale\'s own format', P('03.09.2026', 'de-DE') === '2026-09-03' && P('03/09/2026', 'fr-FR') === '2026-09-03' && P('09/03/2026', 'en-US') === '2026-09-03');
check('parse: ISO works in every locale', P('2026-09-03', 'de-DE') === '2026-09-03' && P('2026-09-03', 'en-US') === '2026-09-03');
check('parse: any separator', P('3-9-2026', 'fr-FR') === '2026-09-03' && P('3 9 2026', 'de-DE') === '2026-09-03');
check('parse: eight bare digits, in the locale\'s order', P('03092026', 'de-DE') === '2026-09-03' && P('20260903', 'en-CA') === '2026-09-03');
check('parse: single-digit day and month', P('2026-9-3', 'en-CA') === '2026-09-03');
check('parse: no impossible days', P('2026-02-30', 'en-CA') === null && P('31.04.2026', 'de-DE') === null && P('2026-13-01', 'en-CA') === null);
check('parse: Feb 29 only in a leap year', P('2028-02-29', 'en-CA') === '2028-02-29' && P('2026-02-29', 'en-CA') === null);
check('parse: a two-digit year is not guessed', P('03.09.26', 'de-DE') === null);
check('parse: junk is null', P('', 'en-CA') === null && P('tomorrow', 'en-CA') === null && P('2026-09', 'en-CA') === null);
check('parse: round-trips through format', ['de-DE', 'fr-FR', 'en-US', 'en-CA', 'en-IN', 'de-CH'].every((l) => P(D.formatDateField('2027-12-31', l), l) === '2027-12-31'));

// ── Keypad ───────────────────────────────────────────────────────────────────
const K = (v, s, e, k) => A.keypadInsert(v, s, e, k);
let r = K('', 0, 0, '1');
check('keypad: a digit types', r.value === '1' && r.caret === 1);
r = ['1', '2', '0', '+', '4', '5'].reduce((acc, k) => K(acc.value, acc.caret, acc.caret, k), { value: '', caret: 0 });
check('keypad: 120+45', r.value === '120+45' && A.evalAmount(r.value) === 16500, J(r));
check('keypad: × and ÷ and − become operators', K('3', 1, 1, '×').value === '3*' && K('3', 1, 1, '÷').value === '3/' && K('3', 1, 1, '\u2212').value === '3-');
check('keypad: an operator after an operator replaces it', K('12+', 3, 3, '-').value === '12-');
check('keypad: no operator first, except minus', K('', 0, 0, '+').value === '' && K('', 0, 0, '-').value === '-');
check('keypad: one point per number', K('1.5', 3, 3, '.').value === '1.5' && K('1.5+2', 5, 5, '.').value === '1.5+2.');
check('keypad: a point first reads 0.', K('', 0, 0, '.').value === '0.' && K('4+', 2, 2, '.').value === '4+0.');
check('keypad: inserts at the caret', J(K('15', 1, 1, '2')) === J({ value: '125', caret: 2 }));
check('keypad: replaces a selection', K('999', 0, 3, '4').value === '4');
check('keypad: back deletes before the caret', J(K('123', 2, 2, 'back')) === J({ value: '13', caret: 1 }) && K('', 0, 0, 'back').value === '');
check('keypad: back deletes a selection', K('12345', 1, 4, 'back').value === '15');
check('keypad: clear', K('12+3', 2, 2, 'clear').value === '');
check('keypad: anything else is ignored', K('12', 2, 2, 'x').value === '12' && K('12', 2, 2, 'e').value === '12');

// ── Separators added while typing digits ─────────────────────────────────────
const type = (keys, l) => [...keys].reduce((t, k) => D.autoSeparate(t, t + k, l), '');
check('typing: a phone number pad gets its separators', type('20261015', 'en-CA') === '2026-10-15' && type('15102026', 'de-DE') === '15.10.2026' && type('10152026', 'en-US') === '10/15/2026');
check('typing: the separator appears once a part is full', type('2026', 'en-CA') === '2026-' && type('202610', 'en-CA') === '2026-10-' && type('1', 'de-DE') === '1');
check('typing: one\'s own separators are kept as typed', type('3/9/2026', 'en-US') === '3/9/2026' && type('2026-9-3', 'en-CA') === '2026-9-3');
check('typing: a keyboard user typing the separators gets one each', type('2026-10-15', 'en-CA') === '2026-10-15' && type('15.10.2026', 'de-DE') === '15.10.2026');
check('typing: deleting is not undone', D.autoSeparate('2026-', '2026', 'en-CA') === '2026' && D.autoSeparate('2026-10-', '2026-10', 'en-CA') === '2026-10');
check('typing: backspacing over a separator to fix a digit carries on', D.autoSeparate('202', '2025', 'en-CA') === '2025-' && D.autoSeparate('2026', '20261', 'en-CA') === '2026-1');
check('typing: an edit in the middle is left alone', D.autoSeparate('2026-1', '20216-1', 'en-CA', false) === '20216-1');
check('typing: nothing past eight digits', D.autoSeparate('2026-10-15', '2026-10-151', 'en-CA') === '2026-10-151');
check('typing: what it builds parses', P(type('20261015', 'en-CA'), 'en-CA') === '2026-10-15' && P(type('15102026', 'de-DE'), 'de-DE') === '2026-10-15');

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
