// The command palette's matching and ranking (src/components/command-palette.tsx).
//
//   node tests/command-palette.mjs
import { loadSrc } from './load-src.mjs';

const { rankCommands, YOU_TITLES } = loadSrc(['src/components/command-palette.tsx'], {});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const c = (label, group = 'Go to') => ({ id: label, label, group, run() {} });
const cmds = [c('Today'), c('Flow · Entries'), c('Settings · Budget years'), c('Settings · Backup & restore'),
  c('Add an entry…', 'Do'), c('Switch to 2027', 'Do'), c('Rent', 'Entries'), c('Budget top-up', 'Entries'), c('Reports')];
const labels = (q) => rankCommands(cmds, q).map((x) => x.label);

check('empty query lists places and actions, not every entry', !labels('').includes('Rent') && labels('').includes('Today'));
check('a prefix finds its page', labels('rep')[0] === 'Reports', JSON.stringify(labels('rep')));
check('several word prefixes must all match', JSON.stringify(labels('bud ye')) === JSON.stringify(['Settings · Budget years']), JSON.stringify(labels('bud ye')));
check('entries are found by name', labels('rent').includes('Rent'));
check('a page outranks an entry on the same match', labels('bud')[0] === 'Settings · Budget years', JSON.stringify(labels('bud')));
check('groups stay together, places before actions before entries', (() => { const g = rankCommands(cmds, 'e').map((x) => x.group); return g.join() === [...g].sort((a, b) => ['Go to', 'Do', 'Entries'].indexOf(a) - ['Go to', 'Do', 'Entries'].indexOf(b)).join(); })());
check('case does not matter', labels('TODAY')[0] === 'Today');
check('no match is an empty list', labels('zzz').length === 0);
check('a year command is found by its number', labels('2027')[0] === 'Switch to 2027');
check('every Settings route has a title', ['accounts', 'years', 'backup', 'ai', 'danger'].every((k) => YOU_TITLES[k]));

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
