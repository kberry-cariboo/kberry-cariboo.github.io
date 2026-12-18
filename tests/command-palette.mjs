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
check('an empty query puts recent commands first, under Recent', (() => { const r = rankCommands(cmds, '', ['Rent', 'Reports']); return r[0].label === 'Rent' && r[0].group === 'Recent' && r[1].label === 'Reports' && r[1].group === 'Recent'; })());
check('a recent command is not listed twice', rankCommands(cmds, '', ['Reports']).filter((x) => x.label === 'Reports').length === 1);
check('a recent id that no longer exists is skipped', rankCommands(cmds, '', ['gone']).every((x) => x.group !== 'Recent'));
check('typing ignores recents', rankCommands(cmds, 'rep', ['Today'])[0].label === 'Reports');
check('every Settings route has a title', ['accounts', 'years', 'backup', 'ai', 'danger'].every((k) => YOU_TITLES[k]));

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
