// "Can I afford it?" on Today: src/lib/afford.ts, browser-free. The answer
// is the lowest the balance reaches once the purchase is taken off, from its
// day to the end of the horizon, against the alert threshold.
//
//   node tests/afford.mjs
import { loadSrc } from './load-src.mjs';

const { affordCheck } = loadSrc(['src/lib/afford.ts'], {});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// Ten days from 3 September 2026: $2,000, rent takes it to $500 on the 6th,
// pay brings it back to $3,000 on the 9th.
const start = new Date(2026, 8, 3);
const bal = [200000, 200000, 200000, 50000, 50000, 50000, 300000, 300000, 300000, 300000];
const days = bal.map((b, i) => ({ balance: b, date: new Date(2026, 8, 3 + i) }));
const T = 20000; // $200 threshold

const ok = affordCheck(days, 10000, '2026-09-03', T);
check('a small buy today stays clear of the threshold', ok.status === 'ok' && ok.low === 40000, J(ok));
check('the low point is the day rent lands', ok.lowDate.getDate() === 6, String(ok.lowDate));
check('headroom is the low less the threshold', ok.headroom === 20000, J(ok));

const tight = affordCheck(days, 35000, '2026-09-03', T);
check('a buy that dips under the threshold but not zero is tight', tight.status === 'tight' && tight.low === 15000, J(tight));

const short = affordCheck(days, 60000, '2026-09-03', T);
check('a buy the rent week cannot carry is short', short.status === 'short' && short.low === -10000, J(short));

const afterPay = affordCheck(days, 60000, '2026-09-09', T);
check('the same buy after payday is fine', afterPay.status === 'ok' && afterPay.low === 240000, J(afterPay));

check('a day outside the horizon says so', affordCheck(days, 100, '2026-12-25', T).status === 'outside');
check('no amount, no answer', affordCheck(days, 0, '2026-09-03', T).status === 'none');
check('a negative amount is not a purchase', affordCheck(days, -500, '2026-09-03', T).status === 'none');
check('a malformed date is not a day', affordCheck(days, 500, 'next week', T).status === 'none');
check('no projection, no answer', affordCheck([], 500, '2026-09-03', T).status === 'none');
check('the start day matches on the calendar day, not the clock',
  affordCheck([{ balance: 1000, date: new Date(2026, 8, 3, 15, 30) }], 100, '2026-09-03', 0).status === 'ok');

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
