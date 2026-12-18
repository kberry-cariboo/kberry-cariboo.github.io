// CSV import: turning a bank's export into dates and amounts.
//
// This is the one path where data the app didn't write comes straight into
// the budget, so its parsers get table tests of their own rather than relying
// on the browser suite's single happy-path file. The date cases are the ones
// that once went wrong: every nn/nn/yyyy was read month-first and never
// range-checked, so a day-first Canadian export filed 5 March on 3 May and
// 25 March on 3 January 2028.
//
//   node tests/csv-import.mjs
import { loadSrc } from './load-src.mjs';

const { parseCSV: parseCsv, parseCsvDate, parseCsvAmount, detectCsvDateOrder, csvYmd, csvLayoutKey, usableCsvMapping } = loadSrc(['src/components/csv-import.tsx']);

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// ── Dates ────────────────────────────────────────────────────────────────────
eq('date: ISO', parseCsvDate('2026-03-05'), '2026-03-05');
eq('date: ISO with slashes and no padding', parseCsvDate('2026/3/5'), '2026-03-05');
eq('date: month-first by default', parseCsvDate('03/05/2026'), '2026-03-05');
eq('date: day-first when asked', parseCsvDate('05/03/2026', 'dmy'), '2026-03-05');
eq('date: dotted day-first (European exports)', parseCsvDate('25.03.2026', 'dmy'), '2026-03-25');
eq('date: an impossible month is rejected, not rolled into another year', parseCsvDate('25/03/2026', 'mdy'), null);
eq('date: an impossible ISO date is rejected', parseCsvDate('2026-13-40'), null);
eq('date: 31 April does not exist', parseCsvDate('04/31/2026'), null);
eq('date: 29 February in a leap year', parseCsvDate('02/29/2028'), '2028-02-29');
eq('date: 29 February outside one', parseCsvDate('29/02/2026', 'dmy'), null);
eq('date: written-out month', parseCsvDate('Jan 5, 2026'), '2026-01-05');
eq('date: a two-digit year is not guessed at', parseCsvDate('03/05/26'), null);
eq('date: blank', parseCsvDate('   '), null);
eq('date: rubbish', parseCsvDate('pending'), null);
eq('date: surrounding whitespace', parseCsvDate('  2026-03-05 '), '2026-03-05');
eq('csvYmd: year out of range', csvYmd(26, 3, 5), null);

// ── Which way round a file is ────────────────────────────────────────────────
eq('order: a day above 12 in first place means day-first', detectCsvDateOrder(['01/02/2026', '25/02/2026']), 'dmy');
eq('order: a day above 12 in second place means month-first', detectCsvDateOrder(['01/02/2026', '02/25/2026']), 'mdy');
eq('order: all ambiguous asks', detectCsvDateOrder(['01/02/2026', '03/04/2026']), null);
eq('order: a file that contradicts itself asks', detectCsvDateOrder(['25/02/2026', '02/25/2026']), null);
eq('order: ISO dates say nothing', detectCsvDateOrder(['2026-02-25']), null);
eq('order: empty column', detectCsvDateOrder([]), null);

// ── Amounts ──────────────────────────────────────────────────────────────────
eq('amount: plain', parseCsvAmount('42.50'), 42.5);
eq('amount: negative', parseCsvAmount('-42.50'), -42.5);
eq('amount: currency and thousands separator', parseCsvAmount('$1,234.56'), 1234.56);
eq('amount: parentheses are negative', parseCsvAmount('($42.50)'), -42.5);
eq('amount: CAD prefix', parseCsvAmount('CAD 12.00'), 12);
eq('amount: blank', parseCsvAmount(''), null);
eq('amount: not a number', parseCsvAmount('n/a'), null);

// ── The file itself ──────────────────────────────────────────────────────────
eq('csv: quoted field with a comma', parseCsv('Date,Description,Amount\n2026-03-05,"Coffee, large",-4.50'),
  [['Date', 'Description', 'Amount'], ['2026-03-05', 'Coffee, large', '-4.50']]);
eq('csv: escaped quote', parseCsv('a\n"He said ""hi"""'), [['a'], ['He said "hi"']]);
eq('csv: CRLF line endings', parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
eq('csv: no trailing newline', parseCsv('a,b\n1,2'), [['a', 'b'], ['1', '2']]);

// Remembering a bank's layout (review §3).
eq('layout key: case and spacing of the headers do not matter', csvLayoutKey([' Date', 'Description ', 'AMOUNT']), csvLayoutKey(['date', 'description', 'amount']));
check('layout key: a different header row is a different bank', csvLayoutKey(['Date', 'Desc', 'Debit', 'Credit']) !== csvLayoutKey(['Date', 'Desc', 'Amount']));
const good = { dateCol: 0, descCol: 1, amountMode: 'split', amountCol: -1, debitCol: 2, creditCol: 3, flipSign: false, dateOrder: 'dmy' };
eq('mapping: a saved one that fits the file is used', usableCsvMapping(good, 4), good);
eq('mapping: a column past the end of the file is refused', usableCsvMapping({ ...good, creditCol: 4 }, 4), null);
eq('mapping: a mangled mode is refused', usableCsvMapping({ ...good, amountMode: 'both' }, 4), null);
eq('mapping: an unknown date order falls back to detection', usableCsvMapping({ ...good, dateOrder: 'ymd' }, 4).dateOrder, null);
eq('mapping: nothing saved', usableCsvMapping(undefined, 4), null);

eq('parse: a leading byte-order mark is not part of the first header', parseCsv('\uFEFFDate,Amount\n2026-01-02,5')[0][0], 'Date');

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
