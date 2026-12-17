// OFX / QFX statements (src/lib/ofx.ts, review §4.5): both dialects (SGML
// OFX 1.x with unclosed tags, XML OFX 2.x), dates, signed amounts, FITIDs,
// descriptions, and the table handed to the CSV importer.
//
//   node tests/ofx.mjs
import { loadSrc } from './load-src.mjs';

const { parseOfx, parseOfxDate, parseOfxAmount, looksLikeOfx, ofxToRows, OFX_HEADERS } = loadSrc(['src/lib/ofx.ts'], {});
const { parseCsvDate, parseCsvAmount } = loadSrc(['src/components/csv-import.tsx'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// A Canadian bank's OFX 1.02 download: SGML, leaf tags never closed, CRLF.
const SGML = [
  'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252',
  'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '',
  '<OFX>', '<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20260903120000<LANGUAGE>ENG</SONRS></SIGNONMSGSRSV1>',
  '<BANKMSGSRSV1><STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS>',
  '<STMTRS><CURDEF>CAD<BANKACCTFROM><BANKID>001<ACCTID>12345<ACCTTYPE>CHECKING</BANKACCTFROM>',
  '<BANKTRANLIST><DTSTART>20260801<DTEND>20260831',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260803120000[-5:EST]<TRNAMT>-42.50<FITID>A1<NAME>LOBLAWS #123<MEMO>GROCERIES</STMTTRN>',
  '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260815<TRNAMT>3250.00<FITID>A2<NAME>PAYROLL ACME CORP</STMTTRN>',
  // 2 March, written day-first in CSV terms: OFX has no such ambiguity.
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260302<TRNAMT>-1,234.56<FITID>A3<NAME>RENT &amp; FEES</STMTTRN>',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260803<TRNAMT>-42.50<FITID>A1<NAME>LOBLAWS #123</STMTTRN>',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>2026XX03<TRNAMT>-5.00<FITID>A4<NAME>BAD DATE</STMTTRN>',
  '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260804<TRNAMT>abc<FITID>A5<NAME>BAD AMOUNT</STMTTRN>',
  '<STMTTRN><TRNTYPE>POS<DTPOSTED>20260805<TRNAMT>-7.25<FITID>A6<NAME>COFFEE<MEMO>coffee</STMTTRN>',
  '</BANKTRANLIST><LEDGERBAL><BALAMT>1000.00<DTASOF>20260831</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
].join('\r\n');

check('detect: SGML header', looksLikeOfx(SGML));
let st = parseOfx(SGML);
check('sgml: reads every good transaction once', st.transactions.length === 4, J(st.transactions));
check('sgml: currency', st.currency === 'CAD', st.currency);
check('sgml: unreadable rows are counted, not imported', st.skipped === 2, String(st.skipped));
const t1 = st.transactions[0];
check('sgml: date ignores time and zone', t1.date === '2026-08-03', t1.date);
check('sgml: negative is money out, in cents', t1.amountCents === -4250, String(t1.amountCents));
check('sgml: NAME and MEMO combine when MEMO adds something', t1.desc === 'LOBLAWS #123 \u2014 GROCERIES', t1.desc);
check('sgml: FITID kept', t1.fitId === 'A1' && t1.trnType === 'DEBIT');
check('sgml: income is positive', st.transactions[1].amountCents === 325000 && st.transactions[1].desc === 'PAYROLL ACME CORP');
check('sgml: thousands separators and entities', st.transactions[2].amountCents === -123456 && st.transactions[2].desc === 'RENT & FEES', J(st.transactions[2]));
check('sgml: an early-month date stays 2 March (no day/month swap)', st.transactions[2].date === '2026-03-02');
check('sgml: a repeated FITID is dropped', st.transactions.filter((t) => t.fitId === 'A1').length === 1);
check('sgml: MEMO equal to NAME is not repeated', st.transactions[3].desc === 'COFFEE', st.transactions[3].desc);

// OFX 2.x: XML with closing tags and a processing instruction.
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX>
  <CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS>
    <CURDEF>USD</CURDEF>
    <BANKTRANLIST>
      <STMTTRN>
        <TRNTYPE>DEBIT</TRNTYPE>
        <DTPOSTED>20261231235959.000[-8:PST]</DTPOSTED>
        <TRNAMT>-15.99</TRNAMT>
        <FITID>X-1</FITID>
        <PAYEE><NAME>Streaming Co</NAME></PAYEE>
      </STMTTRN>
      <STMTTRN>
        <TRNTYPE>CREDIT</TRNTYPE>
        <DTPOSTED>20270101</DTPOSTED>
        <TRNAMT>20.00</TRNAMT>
        <FITID>X-2</FITID>
        <MEMO>Refund</MEMO>
      </STMTTRN>
    </BANKTRANLIST>
  </CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>
</OFX>`;
check('detect: XML processing instruction', looksLikeOfx(XML));
st = parseOfx(XML);
check('xml: two transactions', st.transactions.length === 2, J(st.transactions));
check('xml: a late-evening Dec 31 stays Dec 31', st.transactions[0].date === '2026-12-31', st.transactions[0].date);
check('xml: NAME inside PAYEE', st.transactions[0].desc === 'Streaming Co', st.transactions[0].desc);
check('xml: MEMO when there is no NAME', st.transactions[1].desc === 'Refund' && st.transactions[1].amountCents === 2000);
check('xml: currency', st.currency === 'USD');

// ── Pieces ───────────────────────────────────────────────────────────────────
check('date: invalid calendar day', parseOfxDate('20260231') === null);
check('date: empty', parseOfxDate('') === null && parseOfxDate(null) === null);
check('amount: decimal comma', parseOfxAmount('-12,34') === -1234);
check('amount: plus sign', parseOfxAmount('+5') === 500);
check('amount: rounding to the cent', parseOfxAmount('0.105') === 11 || parseOfxAmount('0.105') === 10);
check('amount: junk', parseOfxAmount('12abc') === null && parseOfxAmount('') === null);
check('detect: a CSV is not OFX', !looksLikeOfx('Date,Description,Amount\n2026-01-01,Coffee,-4.50'));
check('empty file: no transactions', parseOfx('').transactions.length === 0);

// ── The table the CSV importer reads ─────────────────────────────────────────
st = parseOfx(SGML);
const rows = ofxToRows(st);
check('rows: headers', J(OFX_HEADERS) === J(['Date', 'Description', 'Amount', 'FITID']));
check('rows: one per transaction', rows.length === st.transactions.length);
check('rows: the importer reads the dates back exactly', rows.every((r, i) => parseCsvDate(r[0], 'dmy') === st.transactions[i].date && parseCsvDate(r[0], 'mdy') === st.transactions[i].date),
  J(rows.map((r) => r[0])));
check('rows: the importer reads the amounts back exactly', rows.every((r, i) => Math.round(parseCsvAmount(r[2]) * 100) === st.transactions[i].amountCents),
  J(rows.map((r) => r[2])));

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) process.exit(1);
