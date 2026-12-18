// Browser-free unit tests for the parts the browser suite only reaches end to
// end: the backup file, the helpers sync builds its payload with, the two
// IndexedDB stores (receipts, sync base) against an in-memory IndexedDB, and
// reading Claude's replies — refusals, cut-off JSON, proxy and API errors, and
// "Describe it" turning a reply into form fields.
//
//   node tests/sync-backup-ai.mjs
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { loadSrc } from './load-src.mjs';

const store = new Map();
const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

// The Supabase client ai.ts sees, switchable per test.
const sb = { session: null, invoke: async () => ({ data: null, error: { context: { status: 404 } } }) };
const fakeClient = {
  auth: { getSession: async () => ({ data: { session: sb.session } }) },
  functions: { invoke: (...a) => sb.invoke(...a) },
};
let fetchImpl = async () => { throw new Error('fetch not expected'); };
const globals = {
  localStorage,
  indexedDB: globalThis.indexedDB,
  crypto: webcrypto,
  atob: globalThis.atob,
  fetch: (...a) => fetchImpl(...a),
  window: { supabase: { createClient: () => fakeClient }, matchMedia: () => ({ matches: false }) },
};
const load = () => loadSrc(['src/lib/household-sync.ts', 'src/lib/migrate.ts', 'src/lib/ai.ts', 'src/lib/ai-entry.ts', 'src/lib/receipt-store.ts', 'src/lib/sync-base.ts'], globals);
const M = load();

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const rejects = async (p) => { try { await p; return null; } catch (e) { return e; } };

// ── Backup file ─────────────────────────────────────────────────────────────
const sample = {
  entries: [{ id: 'e1', desc: 'Rent', type: 'expense', amount: 165000, category: 'Housing', startDate: '2026-01-01', repeats: true, recurUnit: 'month', recurEvery: 1 }],
  overridesByYr: { 2026: { 'e1-2026-2-1': { amount: 170000, attachment: 'data:image/png;base64,AAAA' } } },
  goals: [{ id: 'g1', name: 'Trip', target: 300000 }],
  accounts: [{ id: 'acct-main', name: 'Chequing' }],
  yearConfigs: [{ year: 2026, openingBalance: 500000 }],
  categories: ['Housing', 'Food', 'Income'],
  currency: 'CAD', locale: 'en-CA', activeYear: 2026,
  sharedItems: [], taxRooms: {},
};
{
  const backup = M.buildHouseholdBackup(sample);
  const keys = M.HOUSEHOLD_BACKUP_FIELDS.map((f) => f.key);
  check('backup: carries every field marked for backups, plus its schema version and date',
    keys.every((k) => k in backup) && backup.schemaVersion === M.SCHEMA_VERSION && !Number.isNaN(Date.parse(backup.exportedAt)), J(Object.keys(backup)));
  check('backup: accounts are in it (the old reminder\'s hand-written list missed them)', 'accounts' in backup && backup.accounts.length === 1);
  const read = JSON.parse(JSON.stringify(backup));
  const back = M.migrateHouseholdPayload(read, read.schemaVersion);
  check('backup: a file at today\'s version reads back unchanged',
    keys.every((k) => J(back[k]) === J(sample[k])), J(keys.filter((k) => J(back[k]) !== J(sample[k]))));
}
{
  // A file from before amounts were cents (schema < 8): dollars become cents,
  // entries, monthly amounts and occurrence amounts alike.
  const old = { schemaVersion: 7, entries: [{ id: 'a', amount: 12.34, monthlyAmounts: [10, 10.5] }], overridesByYr: { 2025: { 'a-2025-0-1': { amount: 9.99 }, 'a-2025-1-1': { skipped: true } } } };
  const d = M.migrateHouseholdPayload(old, old.schemaVersion);
  check('backup: an old dollars file is read as cents',
    d.entries[0].amount === 1234 && J(d.entries[0].monthlyAmounts) === J([1000, 1050]) && d.overridesByYr[2025]['a-2025-0-1'].amount === 999 && d.overridesByYr[2025]['a-2025-1-1'].skipped === true, J(d));
  const again = M.migrateHouseholdPayload(M.migrateHouseholdPayload(old, 7), M.SCHEMA_VERSION);
  check('backup: reading a migrated file again does not convert twice', again.entries[0].amount === 1234, J(again.entries[0]));
}
{
  // What restore does with each field: the same guards as a sync load.
  const seen = {};
  const apply = (key, v) => { let got; M.houseApply(M.HOUSEHOLD_FIELDS.find((f) => f.key === key))(v, (x) => { got = x; }); return got; };
  seen.entriesObj = apply('entries', { not: 'a list' });
  seen.entriesList = apply('entries', []);
  seen.overridesStr = apply('overridesByYr', 'oops');
  seen.currencyNull = apply('currency', null);
  check('restore: a field of the wrong shape is ignored, not written over the household',
    seen.entriesObj === undefined && Array.isArray(seen.entriesList) && seen.overridesStr === undefined && seen.currencyNull === undefined, J(seen));
}

// ── Sync payload helpers ────────────────────────────────────────────────────
{
  const stripped = M.stripOverrideAttachments(sample.overridesByYr);
  check('sync: receipt images are taken out of the overrides sent to the server',
    stripped[2026]['e1-2026-2-1'].attachment === undefined && stripped[2026]['e1-2026-2-1'].amount === 170000, J(stripped));
  check('sync: …without touching the overrides in state', sample.overridesByYr[2026]['e1-2026-2-1'].attachment === 'data:image/png;base64,AAAA');
  const images = M.collectAttachmentsOf(sample.overridesByYr);
  check('sync: images are collected under override:<year>:<occurrence>', J(images) === J({ 'override:2026:e1-2026-2-1': 'data:image/png;base64,AAAA' }), J(images));
  const rejoined = M.attachReceiptImages(stripped, images);
  check('sync: putting the images back gives the original overrides', J(rejoined) === J(sample.overridesByYr), J(rejoined));
  check('sync: nothing to put back returns the same object (no re-render)', M.attachReceiptImages(sample.overridesByYr, images) === sample.overridesByYr);
  const mine = { 2026: { 'e1-2026-2-1': { amount: 1, attachment: 'data:image/png;base64,MINE' } } };
  check('sync: an image already on this device is never replaced by one arriving',
    M.attachReceiptImages(mine, { 'override:2026:e1-2026-2-1': 'data:image/png;base64,THEIRS' })[2026]['e1-2026-2-1'].attachment.endsWith('MINE'));
  check('sync: an image for an override that no longer exists is dropped',
    M.attachReceiptImages(stripped, { 'override:2026:gone-2026-0-1': 'data:image/png;base64,X' }) === stripped);
  const debts = M.normaliseDebtFigures({ visa: { balance: '1200.50', rate: '19.99', payment: '' }, loan: { balance: 'lots' }, bad: null });
  check('sync: debt figures typed as text become numbers; blanks and nonsense stay as they were',
    debts.visa.balance === 1200.5 && debts.visa.rate === 19.99 && debts.visa.payment === '' && debts.loan.balance === 'lots' && debts.bad === null, J(debts));
  check('sync: pickFields keeps only the fields asked for', J(M.pickFields({ a: 1, b: 2, c: 3 }, ['a', 'c'])) === J({ a: 1, c: 3 }));
}

// ── Receipt store and sync base, on an in-memory IndexedDB ────────────────
{
  const url = 'data:image/png;base64,aGVsbG8=';
  const sig = await M.receiptSig(url);
  check('receipts: the signature is the SHA-256 of the image bytes, as the server stores it',
    sig === '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824', sig);
  check('receipts: a value that is not a data URL has no signature', (await M.receiptSig('not a url')) === null);
  await M.receiptStorePut('override:2026:a', { dataUrl: url, sig });
  await M.receiptStorePut('override:2026:b', { dataUrl: url, sig });
  await M.receiptStorePut('override:2026:empty', { sig: 'x' });
  let all = await M.receiptStoreAll();
  check('receipts: stored images read back, and a record with no image is skipped',
    J(Object.keys(all).sort()) === J(['override:2026:a', 'override:2026:b']) && all['override:2026:a'].sig === sig, J(Object.keys(all)));
  await M.receiptStoreDelete('override:2026:a');
  all = await M.receiptStoreAll();
  check('receipts: delete removes one', J(Object.keys(all)) === J(['override:2026:b']), J(Object.keys(all)));
  await M.receiptStoreClear();
  check('receipts: clear empties the store', J(await M.receiptStoreAll()) === '{}');

  const base = { householdId: 'h1', data: { entries: sample.entries }, versions: { entries: '7' } };
  await M.syncBasePut(base);
  await M.syncBasePut({ householdId: 'h2', data: {}, versions: {} });
  const got = await M.syncBaseGet('h1');
  check('sync base: what was agreed with the server reads back per household', J(got) === J(base), J(got));
  check('sync base: another household\'s base is separate', J((await M.syncBaseGet('h2')).versions) === '{}');
  check('sync base: an unknown household has none', (await M.syncBaseGet('nope')) == null);
  await M.syncBaseClear();
  check('sync base: clear removes every household\'s', (await M.syncBaseGet('h1')) == null);
}
{
  // A browser with IndexedDB switched off (some private windows): every call
  // resolves quietly, so the app runs with images in memory.
  const N = loadSrc(['src/lib/receipt-store.ts', 'src/lib/sync-base.ts'], { ...globals, indexedDB: { open() { throw new Error('denied'); } } });
  const r = [await N.receiptStorePut('k', { dataUrl: 'x' }), J(await N.receiptStoreAll()), await N.syncBaseGet('h1'), await N.syncBasePut({ householdId: 'h1' })];
  check('stores: without IndexedDB every call resolves empty instead of throwing', J(r) === J([null, '{}', null, null]), J(r));
}

// ── Claude's replies ────────────────────────────────────────────────────────
{
  const ok = M.aiReadResponse({ content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }], stop_reason: 'end_turn', usage: { output_tokens: 5 } }, {});
  check('ai: the text blocks are joined and parsed; thinking is ignored', ok.data.a === 1 && !ok.truncated && ok.usage.output_tokens === 5, J(ok));
  const plain = M.aiReadResponse({ content: [{ type: 'text', text: 'hello' }] });
  check('ai: without a schema the text comes back as is', plain.text === 'hello' && plain.data === null);
  const codes = [
    [{ content: [], stop_reason: 'refusal', stop_details: { category: 'cyber' } }, 'refusal', /cyber/],
    [{ content: [{ type: 'text', text: '{"a":1' }], stop_reason: 'max_tokens' }, 'bad_json', /cut off/],
    [{ content: [{ type: 'text', text: 'Sure! Here it is: {}' }], stop_reason: 'end_turn' }, 'bad_json', /valid JSON/],
    [{ error: { message: 'x' } }, 'bad_response', /unexpected/],
    [null, 'bad_response', /unexpected/],
  ].map(([body, code, msg]) => { try { M.aiReadResponse(body, {}); return 'no throw'; } catch (e) { return e.code === code && msg.test(e.message) ? 'ok' : `${e.code}: ${e.message}`; } });
  check('ai: a refusal, a cut-off reply, prose instead of JSON and a malformed body each fail with their own code', codes.every((c) => c === 'ok'), J(codes));
  const words = [
    M.aiErrorMessage({ code: 'no_transport', message: '' }),
    M.aiErrorMessage({ code: 'refusal', message: '' }),
    M.aiErrorMessage(new TypeError('Failed to fetch')),
    M.aiErrorMessage({ message: 'Overloaded' }),
    M.aiErrorMessage(null),
  ];
  check('ai: errors are worded for a person', /API key/.test(words[0]) && /declined/.test(words[1]) && /connection/.test(words[2]) && words[3] === 'Overloaded' && words[4] === 'Unknown error', J(words));
  const req = M.aiBuildRequest({ system: 's', messages: [], schema: { type: 'object' }, effort: 'low' });
  check('ai: the request asks for schema-constrained JSON at the given effort, with adaptive thinking',
    req.model === M.AI_MODEL && req.output_config.effort === 'low' && req.output_config.format.type === 'json_schema' && req.thinking.type === 'adaptive' && req.fallbacks === 'default' && req.system === 's', J(req));
  check('ai: a request without a schema or system sends neither', !('format' in M.aiBuildRequest({ messages: [] }).output_config) && !('system' in M.aiBuildRequest({ messages: [] })));
  check('ai: an image data URL becomes an image block; anything else does not',
    J(M.aiImageBlockFromDataUrl('data:image/jpeg;base64,QUJD')) === J({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } })
      && M.aiImageBlockFromDataUrl('data:text/plain;base64,QUJD') === null && M.aiImageBlockFromDataUrl(null) === null);
}
{
  // Transports. Signed out: straight to the API with the person's own key.
  const sent = [];
  fetchImpl = async (url, init) => { sent.push({ url, init }); return { ok: true, json: async () => ({ content: [{ type: 'text', text: '{"x":2}' }], stop_reason: 'end_turn' }) }; };
  const r = await M.callClaude({ messages: [{ role: 'user', content: 'hi' }], schema: {}, apiKey: '  sk-test  ' });
  const h = sent[0] && sent[0].init.headers;
  check('ai: signed out with a key, the call goes direct with the trimmed key', r.via === 'direct' && r.data.x === 2 && h['x-api-key'] === 'sk-test' && h['anthropic-version'] === '2023-06-01' && h['anthropic-beta'] === M.AI_FALLBACK_BETA, J({ r, h }));
  check('ai: …and sends exactly the request aiBuildRequest builds', sent[0].init.body === JSON.stringify(M.aiBuildRequest({ messages: [{ role: 'user', content: 'hi' }], schema: {} })));
  const noKey = await rejects(M.callClaude({ messages: [], apiKey: '   ' }));
  check('ai: no proxy and no key is "no_transport", not a network call', noKey && noKey.code === 'no_transport' && sent.length === 1, J(noKey && noKey.code));
  fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid x-api-key' } }) });
  const bad = await rejects(M.callClaude({ messages: [], apiKey: 'k' }));
  check('ai: the API\'s own error message is passed on', bad && bad.code === 'api_error' && bad.message === 'invalid x-api-key', J(bad && bad.message));
  fetchImpl = async () => ({ ok: false, status: 529, json: async () => { throw new Error('html'); } });
  const html = await rejects(M.callClaude({ messages: [], apiKey: 'k' }));
  check('ai: an error page that is not JSON still says which status', html && /529/.test(html.message), J(html && html.message));
}
{
  // Signed in with the proxy deployed: the proxy is used, and its errors are
  // shown rather than quietly spending the person's own key.
  const P = loadSrc(['src/lib/ai.ts'], globals);
  sb.session = { user: { id: 'u' } };
  const calls = [];
  sb.invoke = async (fn, { body }) => {
    calls.push(body);
    if (body.ping) return { data: { ok: true }, error: null };
    return { data: null, error: { message: 'Edge Function returned a non-2xx status code', context: { status: 429, json: async () => ({ error: 'Monthly AI limit reached' }) } } };
  };
  fetchImpl = async () => { throw new Error('must not fall back to the key'); };
  const e = await rejects(P.callClaude({ messages: [], apiKey: 'sk-would-cost-money' }));
  check('ai: a proxy error is shown, and the personal key is not used instead', e && e.code === 'proxy_error' && e.message === 'Monthly AI limit reached', J(e && e.message));
  check('ai: the proxy was asked once whether it is there', calls.filter((b) => b.ping).length === 1, J(calls));
  sb.invoke = async (fn, { body }) => (body.ping ? { data: { ok: true }, error: null } : { data: { content: [{ type: 'text', text: '{"y":3}' }] }, error: null });
  const ok = await P.callClaude({ messages: [], schema: {} });
  check('ai: through the proxy, the reply is read the same way', ok.via === 'proxy' && ok.data.y === 3, J(ok));
  sb.session = null;
}
{
  // "Describe it": the reply turned into form fields.
  const cats = ['Bills', 'Food', 'Housing'];
  const full = M.entryPatchFromAi({ desc: '  Netflix ', type: 'expense', amount: 17.99, category: 'Bills', start_date: '2026-09-15', repeats: true, recur_every: 1, recur_unit: 'month', recur_days: [], recur_end: '', notes: '' }, { categories: cats });
  check('describe: a sensible reply fills the form',
    J(full.patch) === J({ repeats: true, desc: 'Netflix', type: 'expense', amount: '17.99', category: 'Bills', startDate: '2026-09-15', recurUnit: 'month', recurEvery: 1, recurDays: [] }), J(full.patch));
  const bad = M.entryPatchFromAi({ desc: '', type: 'gift', amount: -5, category: 'Groceries', start_date: '2026-02-30', repeats: 'yes', recur_unit: 'fortnight' }, { categories: cats });
  check('describe: an impossible date, an unknown category, a negative amount and an unknown type are all left out',
    J(bad.patch) === J({ repeats: false }), J(bad.patch));
  const odd = M.entryPatchFromAi({ repeats: true, recur_unit: 'fortnight', recur_every: 0, recur_days: [1, 2] });
  check('describe: an unknown schedule falls back to monthly, every 1, with no weekdays', odd.patch.recurUnit === 'month' && odd.patch.recurEvery === 1 && J(odd.patch.recurDays) === '[]', J(odd.patch));
  const weekly = M.entryPatchFromAi({ repeats: true, recur_unit: 'week', recur_every: 1, recur_days: [1, 3, 3, 9, -1, 2.5] });
  check('describe: weekdays are kept only when real, once each', J(weekly.patch.recurDays) === J([1, 3]), J(weekly.patch.recurDays));
  const fortnight = M.entryPatchFromAi({ repeats: true, recur_unit: 'week', recur_every: 2, recur_days: [1, 4], start_date: '2026-09-04' });
  check('describe: every two weeks on two days is cut to the start date\'s weekday, and says so',
    J(fortnight.patch.recurDays) === J([5]) && /every 2 weeks can only fall on one weekday, so it's set to Fri/.test(fortnight.note), J(fortnight));
  const formStart = M.entryPatchFromAi({ repeats: true, recur_unit: 'week', recur_every: 3, recur_days: [0, 6] }, { formStart: '2026-09-08' });
  check('describe: with no date in the reply, the form\'s start date picks the weekday', J(formStart.patch.recurDays) === J([2]), J(formStart.patch));
  const end = M.entryPatchFromAi({ repeats: true, start_date: '2026-09-01', recur_end: '2026-08-01' });
  check('describe: an end date before the start is left out', !('recurEnd' in end.patch), J(end.patch));
  const oneOff = M.entryPatchFromAi({ repeats: false, recur_unit: 'week', recur_days: [1], recur_end: '2027-01-01' });
  check('describe: a one-off carries no schedule fields', J(oneOff.patch) === J({ repeats: false }), J(oneOff.patch));
  check('describe: no reply at all fills nothing', J(M.entryPatchFromAi(null).patch) === J({ repeats: false }));
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
