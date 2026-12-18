// No static inline styles in the components.
//
// A `style={{ marginBottom: 12 }}` is a value the stylesheet cannot see: it
// ignores the spacing and type tokens, it cannot change with a breakpoint or
// the theme, and it outranks every cascade layer, so a responsive rule written
// to override it silently loses. 53 of them had accumulated; they are classes
// now (src/styles.css, `@layer utilities` for single-value helpers, a component
// class for anything that combines several).
//
// A style prop that depends on data — a bar's width, a category's own colour,
// a chart position — is what inline styles are for and is not flagged: only
// objects made entirely of literal values are.
//
//   node tests/inline-styles.mjs
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  ...readdirSync(join(ROOT, 'src/components')).filter((f) => f.endsWith('.tsx')).map((f) => 'src/components/' + f),
  'src/App.tsx',
];
const STYLE = /style=\{\{([^{}]*)\}\}/g;
const ALL_LITERAL = /^\s*([a-zA-Z]+\s*:\s*(-?[\d.]+|"[^"]*"|'[^']*')\s*,?\s*)+$/;
const found = [];
for (const f of files) {
  const src = readFileSync(join(ROOT, f), 'utf8');
  for (const m of src.matchAll(STYLE)) {
    if (ALL_LITERAL.test(m[1])) found.push(`${f}:${src.slice(0, m.index).split('\n').length}  style={{${m[1].trim()}}}`);
  }
}
if (found.length) {
  console.log(`FAIL inline-styles: ${found.length} static style prop(s); use a class in src/styles.css\n  ` + found.join('\n  '));
  process.exit(1);
}
console.log(`PASS inline-styles: no static style props in ${files.length} files`);
