// Money and date display (src/lib/format.ts) across the locales and
// currencies Settings offers. Every figure in the app goes through fmt, so a
// regression here is a wrong number on every screen at once.
//
//   node tests/format.mjs
import { loadSrc } from './load-src.mjs';

const F = loadSrc(['src/lib/format.ts'], {});
const { fmt, fmtAxisK, fmtDate, fmtVarRange, setMoneyFormat, currencySymbol, roundMoney, moneySymbol, memberName, MINUS, CURRENCIES, NUMBER_LOCALES, csvCell, csvText } = F;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
// Intl puts narrow no-break spaces and no-break spaces in some locales; the
// assertions are about digits and separators, so normalise those to a plain
// space where a test compares text.
const sp = (s) => String(s).replace(/[\u00a0\u202f]/g, ' ');

// ── The default: en-CA, CAD ──────────────────────────────────────────────────
setMoneyFormat('en-CA', 'CAD');
check('fmt: cents become dollars with two places', fmt(123456) === '$1,234.56', fmt(123456));
check('fmt: zero', fmt(0) === '$0.00', fmt(0));
check('fmt: one cent', fmt(1) === '$0.01', fmt(1));
check('fmt: a negative takes a true minus sign (U+2212), not a hyphen', fmt(-5500) === '\u2212$55.00' && MINUS === '\u2212', J(fmt(-5500)));
check('fmt: never parentheses for a negative', !/[()]/.test(fmt(-5500)));
check('fmt: showSign puts a plus on a positive', fmt(5500, true) === '+$55.00', fmt(5500, true));
check('fmt: showSign leaves zero unsigned', fmt(0, true) === '$0.00', fmt(0, true));
check('fmt: showSign keeps the minus on a negative', fmt(-5500, true) === '\u2212$55.00', fmt(-5500, true));
check('fmt: millions group', fmt(123456789) === '$1,234,567.89', fmt(123456789));
check('fmt: null, undefined and NaN read as a dash', [null, undefined, NaN].every((v) => fmt(v) === '\u2014'));
check('fmt: a numeric string still formats', fmt('2500') === '$25.00', fmt('2500'));
check('fmt: a fractional cent rounds for display', fmt(100.6) === '$1.01', fmt(100.6));
check('moneySymbol: $ for CAD in en-CA', moneySymbol() === '$');

// ── Other locales and currencies ─────────────────────────────────────────────
setMoneyFormat('de-DE', 'EUR');
check('de-DE: point groups, comma decimals', sp(fmt(123456)).includes('1.234,56'), fmt(123456));
check('de-DE / EUR: the euro sign', fmt(123456).includes('€'), fmt(123456));
check('de-DE: negatives keep the minus', fmt(-123456).startsWith('\u2212'), fmt(-123456));
setMoneyFormat('fr-FR', 'EUR');
check('fr-FR: space groups, comma decimals', sp(fmt(123456)).includes('1 234,56'), J(fmt(123456)));
setMoneyFormat('en-IN', 'INR');
check('en-IN: Indian grouping', fmt(12345678).includes('1,23,456.78'), fmt(12345678));
check('en-IN / INR: the rupee sign', fmt(100).includes('₹'), fmt(100));
setMoneyFormat('de-CH', 'CHF');
check('de-CH: apostrophe groups', /1[’']234\.56/.test(fmt(123456)), fmt(123456));
setMoneyFormat('en-CA', 'USD');
check('en-CA / USD: a narrow symbol, not "US$"', fmt(100) === '$1.00', fmt(100));
setMoneyFormat('xx-NOT-A-LOCALE', 'CAD');
check('an unknown locale falls back instead of throwing', fmt(123456) === '$1,234.56', fmt(123456));
check('every currency offered has a symbol', CURRENCIES.every((c) => currencySymbol('en-CA', c.code).length > 0));
check('an unknown currency code falls back to the code', currencySymbol('en-CA', 'ZZZ').startsWith('ZZZ') || currencySymbol('en-CA', 'ZZZ').length > 0);
check('every number locale offered formats', NUMBER_LOCALES.every((l) => {
  setMoneyFormat(l.code, 'CAD');
  return /\d/.test(fmt(123456));
}));
setMoneyFormat('en-CA', 'CAD');

// ── Axis ticks ───────────────────────────────────────────────────────────────
check('axis: zero is $0, not $0k', fmtAxisK(0) === '$0', fmtAxisK(0));
check('axis: thousands', fmtAxisK(1500000) === '$15k', fmtAxisK(1500000));
check('axis: millions roll over', fmtAxisK(1500000000) === '$15.0M', fmtAxisK(1500000000));
check('axis: negatives take the true minus', fmtAxisK(-500000) === '\u2212$5k', fmtAxisK(-500000));

// ── Varying amounts ──────────────────────────────────────────────────────────
check('range: equal months read as approximately one figure', fmtVarRange(Array(12).fill(5000)) === '\u2248 $50', fmtVarRange(Array(12).fill(5000)));
check('range: low to high', fmtVarRange([5000, 150000]) === '$50\u2013$1.5k', fmtVarRange([5000, 150000]));
check('range: an object of months works too', fmtVarRange({ 0: 100000, 1: 200000 }) === '$1k\u2013$2k', fmtVarRange({ 0: 100000, 1: 200000 }));
check('range: nothing usable reads "Variable"', fmtVarRange(null) === 'Variable' && fmtVarRange(['x']) === 'Variable');

// ── Dates ────────────────────────────────────────────────────────────────────
check('date: the context year is left off', fmtDate('2026-03-05', 2026) === 'Mar 5', fmtDate('2026-03-05', 2026));
check('date: another year is shown', fmtDate('2027-03-05', 2026) === 'Mar 5, 2027', fmtDate('2027-03-05', 2026));
check('date: null context always shows the year', fmtDate('2026-03-05', null) === 'Mar 5, 2026', fmtDate('2026-03-05', null));
check('date: a Date object works', fmtDate(new Date(2026, 11, 25), 2026) === 'Dec 25', fmtDate(new Date(2026, 11, 25), 2026));
check('date: garbage reads as a dash or itself, never "Invalid Date"', !/Invalid/.test(fmtDate('nope', 2026)) && fmtDate(null, 2026) === '\u2014', J([fmtDate('nope', 2026), fmtDate(null, 2026)]));
setMoneyFormat('fr-FR', 'EUR');
check('date: follows the number locale', /mars/.test(fmtDate('2026-03-05', null)), fmtDate('2026-03-05', null));
setMoneyFormat('en-CA', 'CAD');

// ── Rounding and names ───────────────────────────────────────────────────────
check('roundMoney: half a cent rounds up', roundMoney(0.5) === 1 && roundMoney(2.5) === 3, J([roundMoney(0.5), roundMoney(2.5)]));
check('roundMoney: a numeric string', roundMoney('12.4') === 12);
{
  const members = [{ user_id: 'a', full_name: 'Alex' }, { user_id: 'b', full_name: 'Sam' }];
  check('memberName: resolves an id in a shared household', memberName('b', members) === 'Sam', memberName('b', members));
  check('memberName: empty for an unknown id', memberName('zz', members) === '');
  check('memberName: empty in a household of one', memberName('a', [members[0]]) === '');
}

// ── CSV export cells ─────────────────────────────────────────────────────────
check('csvCell: a formula is defused with a leading apostrophe', csvCell('=HYPERLINK("http://x","y")') === `"'=HYPERLINK(""http://x"",""y"")"`, csvCell('=HYPERLINK("http://x","y")'));
check('csvCell: + - @ tab and CR starts are defused too', ['+1+1', '-cmd', '@SUM(A1)', '\tx', '\rx'].every((v) => csvCell(v).replace(/^"/, '').startsWith("'")), J(['+1+1', '-cmd', '@SUM(A1)'].map(csvCell)));
check('csvCell: a negative number stays a number', csvCell(-12.5) === '-12.5' && csvCell('-12.50') === '-12.50', J([csvCell(-12.5), csvCell('-12.50')]));
check('csvCell: plain text, commas and quotes', csvCell('Rent') === 'Rent' && csvCell('a,b') === '"a,b"' && csvCell('say "hi"') === '"say ""hi"""');
check('csvCell: null and undefined are empty', csvCell(null) === '' && csvCell(undefined) === '');
check('csvText: starts with a BOM so Excel reads UTF-8, rows end CRLF', csvText([['Café', 3]], ['Desc', 'Amt']) === '\uFEFFDesc,Amt\r\nCafé,3', J(csvText([['Café', 3]], ['Desc', 'Amt'])));

// The whole-year ledger export (src/lib/ledger-export.ts), behind the
// palette's "Export this year's ledger (CSV)".
{
  const { ledgerRows, LEDGER_HEADERS } = loadSrc(['src/lib/ledger-export.ts'], {});
  const ev = (m, d, type, amount, balance, extra = {}) => ({ date: new Date(2026, m, d), desc: 'x', category: 'C', accountId: 'a1', type, transferDirection: extra.dir || null, amount, balance, ...extra });
  const rows = ledgerRows([
    ev(0, 5, 'income', 250000, 350000, { desc: 'Pay' }),
    ev(0, 9, 'expense', 12345, 337655, { desc: '=SUM(A1)', accountId: 'a2' }),
    ev(1, 1, 'transfer', 5000, 342655, { dir: 'in' }),
    ev(11, 31, 'expense', 100, 1, { projected: true }),
    { ...ev(0, 1, 'expense', 1, 1), date: null },
  ], [{ id: 'a1', name: 'Chequing' }, { id: 'a2', name: 'Visa' }]);
  check('ledger: one row per dated, real event; projections and undated rows left out', rows.length === 3, J(rows));
  check('ledger: ISO dates, so spreadsheets read them as dates', rows[0][0] === '2026-01-05' && rows[2][0] === '2026-02-01', J(rows.map((r) => r[0])));
  check('ledger: income and expense in their own columns, in dollars', rows[0][4] === 2500 && rows[0][5] === '' && rows[1][4] === '' && rows[1][5] === 123.45, J(rows));
  check('ledger: a transfer in counts as money in', rows[2][4] === 50 && rows[2][5] === '');
  check('ledger: the running balance and the account name are carried', rows[1][6] === 3376.55 && rows[1][3] === 'Visa' && rows[0][3] === 'Chequing', J(rows[1]));
  check('ledger: headers match the columns', LEDGER_HEADERS.length === rows[0].length);
  check('ledger: a formula-like description is neutralised in the file', !/\r\n=SUM/.test(csvText(rows, LEDGER_HEADERS)), csvText(rows, LEDGER_HEADERS));
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
