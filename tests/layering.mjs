// The source tree's dependency direction, enforced.
//
//   lib/         pure logic, storage, sync, formatting — no React views, no hooks
//   components/  views; may use lib/
//   app/         App's hooks; may use lib/ and components/
//   App.tsx      composes all of it
//
// A lib file that imports a component drags the whole UI into anything that
// loads it (a browser-free test, the service worker, a future Edge Function
// sharing the schedule engine) and makes a cycle one import away. Three lib
// files did — for toast() and the export toolbar — until they moved.
//
//   node tests/layering.mjs
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const RULES = {
  lib: ['../components/', '../app/', '../App'],
  components: ['../app/', '../App'],
};
const problems = [];
let files = 0;
for (const [dir, banned] of Object.entries(RULES)) {
  for (const f of readdirSync(join(ROOT, dir)).filter((n) => /\.tsx?$/.test(n))) {
    files++;
    const src = readFileSync(join(ROOT, dir, f), 'utf8');
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?from\s+"([^"]+)"/g)) {
      if (banned.some((b) => m[1].startsWith(b))) problems.push(`src/${dir}/${f} imports ${m[1]}`);
    }
  }
}
if (problems.length) {
  console.log('FAIL layering: imports against the dependency direction\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`PASS layering: ${files} files in lib/ and components/ import only downward`);
