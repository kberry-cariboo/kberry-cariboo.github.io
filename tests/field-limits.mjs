// Every field the user types into has a limit.
//
// A number field needs both min and max, so a stray keypress can't save
// $1e21 or a negative goal; a text field needs maxLength, so a paste can't
// store a novel as a category name. The checks behind Save live in
// src/lib/validate.ts (tests/validate.mjs); this keeps the inputs themselves
// honest so the browser refuses bad values before Save is even pressed.
//
// Exempt: read-only fields, and the two components that enforce their own
// limit (DateField checks the date, MoneyInput refuses past the money ceiling).
//
//   node tests/field-limits.mjs
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components');
const EXEMPT = new Set(['date-field.tsx', 'money-input.tsx']);
const TEXT = new Set(['text', 'email', 'password', 'search', 'url', 'tel']);
const bad = [];
let seen = 0;
for (const f of readdirSync(DIR).filter((n) => n.endsWith('.tsx') && !EXEMPT.has(n))) {
  const src = readFileSync(join(DIR, f), 'utf8');
  for (const m of src.matchAll(/<(input|textarea)\b[\s\S]*?\/?>/g)) {
    const tag = m[0];
    if (/\breadOnly\b/.test(tag)) continue;
    const at = `${f}:${src.slice(0, m.index).split('\n').length}`;
    const type = m[1] === 'textarea' ? 'text' : (tag.match(/\btype="(\w+)"/) || [])[1] || (/\btype=\{/.test(tag) ? 'password' : 'text');
    if (type === 'number') {
      seen++;
      for (const k of ['min', 'max']) if (!new RegExp(`\\b${k}=`).test(tag)) bad.push(`${at} number field has no ${k}`);
    } else if (TEXT.has(type)) {
      seen++;
      if (!/\bmaxLength=/.test(tag)) bad.push(`${at} ${type} field has no maxLength`);
    }
  }
}
if (seen < 40) bad.push(`only ${seen} fields found — has the markup changed shape?`);
if (bad.length) {
  console.error('FAIL field-limits:\n  ' + bad.join('\n  '));
  process.exit(1);
}
console.log(`PASS field-limits: ${seen} typed fields, every one limited`);
