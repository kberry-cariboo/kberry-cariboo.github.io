// supabase/deploy/<name>.ts is each Edge Function in one file, for deploying
// from the dashboard's code editor (which cannot add ../_shared/). A bundle
// that no longer matches its source would deploy yesterday's function, so this
// rebuilds each one in memory and fails on any difference.
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { FUNCTIONS, bundle } from '../scripts/bundle-functions.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL ' + msg); } };

check(FUNCTIONS.length >= 4, `expected at least 4 functions, found ${FUNCTIONS.join(', ')}`);
for (const name of FUNCTIONS) {
  const file = join(ROOT, 'supabase', 'deploy', name + '.ts');
  const want = bundle(name);
  check(existsSync(file) && readFileSync(file, 'utf8') === want,
    `supabase/deploy/${name}.ts is out of date: run node scripts/bundle-functions.mjs and commit it`);
  // One file means no relative imports left: only what the runtime fetches.
  const rel = [...want.matchAll(/^import[^'"]*["'](\.[^'"]+)["']/gm)].map((m) => m[1]);
  check(rel.length === 0, `supabase/deploy/${name}.ts still imports ${rel.join(', ')}`);
  check(/Deno\.serve\(/.test(want), `supabase/deploy/${name}.ts never calls Deno.serve`);
}
console.log(`${pass}/${pass + fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
