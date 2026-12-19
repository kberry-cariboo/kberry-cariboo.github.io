// The input rules every form uses (src/lib/validate.ts): amounts, plain
// numbers, dates and text, with the limits the server also enforces.
//
//   node tests/validate.mjs
import { loadSrc } from './load-src.mjs';

const V = loadSrc(['src/lib/validate.ts'], {});
const { checkMoney, checkNumber, checkPercent, checkDate, checkText, MONEY_MAX_CENTS } = V;
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = JSON.stringify;
const cents = (raw, rules) => checkMoney(raw, rules).value;
const err = (r) => (r.ok ? null : r.error);

// ── Amounts ─────────────────────────────────────────────────────────────────
check('money: plain, grouped, with a symbol, padded', [cents('1234.5'), cents('1,234.50'), cents('$1,234.50'), cents(' 12 ')].join() === '123450,123450,123450,1200');
check('money: a leading point', cents('.5') === 50);
check('money: whole cents, never a float', cents('0.07') === 7 && cents('19.99') === 1999 && cents('1.10') === 110);
check('money: text is refused with a sentence', /needs a number/.test(err(checkMoney('abc'))), err(checkMoney('abc')));
for (const bad of ['1e5', '1.2.3', '12,34', '--4', 'Infinity', 'NaN', '0x10', '1 000 abc']) {
  check(`money: "${bad}" is refused`, !checkMoney(bad).ok, J(checkMoney(bad)));
}
check('money: more than two decimals is refused, not rounded', /two decimal/.test(err(checkMoney('12.345'))));
check('money: negative refused by default', /negative/.test(err(checkMoney('-40'))));
check('money: negative allowed where it means something', cents('-40', { allowNegative: true }) === -4000 && cents('\u221240', { allowNegative: true }) === -4000);
check('money: zero refused by default, allowed when asked', !checkMoney('0').ok && cents('0', { allowZero: true }) === 0);
check('money: empty is needed, or null when optional', /needed/.test(err(checkMoney(''))) && checkMoney('', { required: false }).value === null);
check('money: the ceiling', checkMoney('999999999.99').ok && !checkMoney('1000000000').ok && /can\u2019t be more than \$999,999,999\.99/.test(err(checkMoney('1000000000'))), err(checkMoney('1000000000')));
check('money: the ceiling is under the server limit', MONEY_MAX_CENTS < 1e12);
check('money: a field maximum', !checkMoney('600', { maxCents: 50000 }).ok && checkMoney('500', { maxCents: 50000 }).ok);
check('money: a field minimum', !checkMoney('-10', { allowNegative: true, minCents: -500 }).ok);
check('money: the label is in the message', /^Target /.test(err(checkMoney('x', { label: 'Target' }))));
check('money: null and undefined are empty, not zero', !checkMoney(null).ok && !checkMoney(undefined).ok);

// ── Plain numbers ───────────────────────────────────────────────────────────
check('number: within bounds', checkNumber('7', { min: 1, max: 99 }).value === 7);
check('number: bounds are inclusive', checkNumber('1', { min: 1, max: 99 }).ok && checkNumber('99', { min: 1, max: 99 }).ok);
check('number: outside the bounds says them', /between 1 and 99/.test(err(checkNumber('0', { min: 1, max: 99 }))) && !checkNumber('100', { min: 1, max: 99 }).ok);
check('number: a whole number field refuses a fraction', /whole number/.test(err(checkNumber('2.5', { min: 1, max: 99 }))));
check('number: exponent notation is refused', !checkNumber('1e1', { min: 0, max: 100 }).ok);
check('percent: 0 to 100, three decimals, a trailing % is fine', checkPercent('19.99%').value === 19.99 && checkPercent('0').ok && checkPercent('100').ok);
check('percent: over 100 and below 0 refused', !checkPercent('100.5').ok && !checkPercent('-1').ok);
check('percent: four decimals refused', !checkPercent('5.1234').ok);

// ── Dates ───────────────────────────────────────────────────────────────────
check('date: a real day', checkDate('2026-02-28').value === '2026-02-28' && checkDate('2028-02-29').ok);
check('date: an impossible day is refused', /real day/.test(err(checkDate('2026-02-30'))) && !checkDate('2026-13-01').ok && !checkDate('2026-00-10').ok && !checkDate('2026-04-31').ok);
check('date: not a leap year', !checkDate('2027-02-29').ok);
check('date: the year range', /between 1900 and 2200/.test(err(checkDate('1899-12-31'))) && !checkDate('2201-01-01').ok && checkDate('1900-01-01').ok && checkDate('2200-12-31').ok);
check('date: other shapes are refused', !checkDate('03/09/2026').ok && !checkDate('2026-9-3').ok && !checkDate('yesterday').ok);
check('date: before a minimum, with the field\u2019s own message', err(checkDate('2026-01-01', { min: '2026-02-01', minMessage: 'The end can\u2019t be before the start.' })) === 'The end can\u2019t be before the start.');
check('date: after a maximum names it', /after Dec 31, 2026/.test(err(checkDate('2027-01-01', { max: '2026-12-31' }))), err(checkDate('2027-01-01', { max: '2026-12-31' })));
check('date: optional empty is null', checkDate('', { required: false }).value === null);

// ── Text ────────────────────────────────────────────────────────────────────
check('text: trimmed', checkText('  Rent ').value === 'Rent');
check('text: required', /needed/.test(err(checkText('   '))));
check('text: a length ceiling, with the count', /at most 120 characters \(it has 121\)/.test(err(checkText('x'.repeat(121)))));
check('text: control characters become spaces', checkText('Rent\u0007\u0000 May').value === 'Rent   May');
check('text: optional empty is ""', checkText('', { required: false }).value === '');

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
