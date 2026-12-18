// The chart rule: every chart is readable without seeing it.
//
//   1. Every chart component (AreaChart, BarChart, LineChart, PieChart) is
//      given an ariaLabel: a sentence that states what it shows and its key
//      figures, which mini-recharts turns into role="img" + aria-label.
//   2. Any hand-drawn picture marked role="img" carries an aria-label.
//   3. A chart with no label is hidden from assistive technology rather than
//      read out as a pile of <path> and <text> nodes.
//
// The browser half of the rule (the labels say real numbers, and a label that
// points to "the table below" has one) is a regression test:
// "charts: every chart says what it shows".
//
//   node tests/chart-a11y.mjs
import { readFileSync, readdirSync } from 'fs';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};

// The opening tag that starts at `i`, read up to its closing ">" with braces
// counted, so an arrow function inside a prop (`(m) => m.id`) doesn't end it.
function openingTag(src, i) {
  let depth = 0;
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return src.slice(i, j + 1);
  }
  return src.slice(i);
}
const lineOf = (src, i) => src.slice(0, i).split('\n').length;

const dir = new URL('../src/components/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.tsx'));
const charts = [];
const unlabelled = [];
const imgs = [];
const bareImgs = [];
for (const f of files) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  for (const m of src.matchAll(/<(AreaChart|BarChart|LineChart|PieChart)\b/g)) {
    const tag = openingTag(src, m.index);
    charts.push(`${f}:${lineOf(src, m.index)}`);
    if (!/\bariaLabel=/.test(tag)) unlabelled.push(`${f}:${lineOf(src, m.index)} <${m[1]}>`);
  }
  for (const m of src.matchAll(/role="img"/g)) {
    // Back to the start of the element this attribute sits on.
    const start = src.lastIndexOf('<', m.index);
    const tag = openingTag(src, start);
    imgs.push(`${f}:${lineOf(src, start)}`);
    if (!/aria-label(ledby)?=/.test(tag)) bareImgs.push(`${f}:${lineOf(src, start)}`);
  }
}
check(`charts: all ${charts.length} chart components found are given an ariaLabel`, charts.length >= 10 && unlabelled.length === 0,
  charts.length < 10 ? `only ${charts.length} charts found — has the scan broken?` : unlabelled.join('\n  ↳ '));
check(`pictures: all ${imgs.length} role="img" elements carry an aria-label`, bareImgs.length === 0, bareImgs.join('\n  ↳ '));

const lib = readFileSync(new URL('../src/vendor/mini-recharts.js', import.meta.url), 'utf8');
check('mini-recharts: a labelled chart is role="img"; an unlabelled one is hidden',
  /role: 'img', 'aria-label': ariaLabel/.test(lib) && /'aria-hidden': 'true'/.test(lib));
const spread = (lib.match(/\.\.\.a11y\(ariaLabel\)/g) || []).length;
check('mini-recharts: both chart roots (cartesian and pie) apply it', spread >= 2, `applied ${spread} times`);

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
