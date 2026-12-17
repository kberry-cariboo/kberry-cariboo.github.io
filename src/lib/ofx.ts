  // OFX / QFX statements (review §4.5): the bank download format that, unlike
  // CSV, says unambiguously which number is the day and which the month
  // (DTPOSTED is always YYYYMMDD), which way money moved (TRNAMT is signed),
  // and which transaction is which (FITID).
  //
  // Two dialects reach us. OFX 1.x is SGML: a header block of KEY:VALUE lines,
  // then tags that are often never closed (`<TRNAMT>-42.50` and the next tag
  // on the next line). OFX 2.x is well-formed XML. QFX is Quicken's name for
  // the same thing with an extra <INTU.BID>. One tolerant reader handles all
  // three: it never needs a closing tag for a leaf value.
  //
  // Pure: text in, transactions out. Money is integer cents.

  export interface OfxTransaction {
    /** YYYY-MM-DD as the bank posted it. */
    date: string;
    desc: string;
    /** Signed: negative is money out. */
    amountCents: number;
    fitId: string;
    trnType: string;
  }
  export interface OfxStatement {
    transactions: OfxTransaction[];
    currency: string | null;
    /** Transactions dropped because a field couldn't be read. */
    skipped: number;
  }

  // Whether this text looks like OFX at all (header or root tag), so a file
  // with the wrong extension still goes to the right reader.
  export function looksLikeOfx(text) {
    const head = String(text || "").slice(0, 2000);
    return /OFXHEADER\s*:/i.test(head) || /<\?OFX\b/i.test(head) || /<OFX>/i.test(head);
  }

  // A leaf value: the text after <TAG> up to the next tag or line end.
  function leaf(block, tag) {
    const m = new RegExp("<" + tag + ">([^<\\r\\n]*)", "i").exec(block);
    return m ? decode(m[1].trim()) : "";
  }
  function decode(s) {
    return s
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
      .replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  }

  // DTPOSTED: YYYYMMDD, optionally HHMMSS[.XXX] and [offset:TZ]. The calendar
  // day is the first eight digits as the bank wrote them; converting through
  // a time zone would move late-evening transactions to the wrong day.
  export function parseOfxDate(s) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(s || "").trim());
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    const t = new Date(y, mo - 1, d);
    if (y < 1900 || y > 2200 || t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  }
  // TRNAMT: signed decimal. Some European banks write a decimal comma.
  export function parseOfxAmount(s) {
    let v = String(s || "").trim().replace(/\s/g, "");
    if (!v) return null;
    if (/,\d{1,2}$/.test(v) && !/\./.test(v)) v = v.replace(",", ".");
    v = v.replace(/,/g, "");
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(v)) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.round(n * 100);
  }

  export function parseOfx(text): OfxStatement {
    const src = String(text || "");
    const transactions: OfxTransaction[] = [];
    let skipped = 0;
    const seen = new Set();
    // Each transaction runs from <STMTTRN> to </STMTTRN>, or to the next
    // <STMTTRN> / list end when the SGML file leaves aggregates unclosed too.
    const re = /<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi;
    let m;
    while ((m = re.exec(src))) {
      const block = m[1];
      if (!block.trim()) continue;
      const date = parseOfxDate(leaf(block, "DTPOSTED") || leaf(block, "DTUSER"));
      const amountCents = parseOfxAmount(leaf(block, "TRNAMT"));
      // NAME is the payee line; some banks leave it generic and put the detail
      // in MEMO, so a MEMO that adds something is appended.
      const name = leaf(block, "NAME") || leaf(block, "PAYEE") || "";
      const memo = leaf(block, "MEMO");
      let desc = name || memo;
      if (name && memo && memo.toLowerCase() !== name.toLowerCase() && !name.toLowerCase().includes(memo.toLowerCase())) {
        desc = `${name} \u2014 ${memo}`;
      }
      const fitId = leaf(block, "FITID");
      if (!date || amountCents === null) {
        skipped++;
        continue;
      }
      // The same FITID twice in one file is the same transaction (some banks
      // repeat pending items); keep the first.
      if (fitId) {
        if (seen.has(fitId)) continue;
        seen.add(fitId);
      }
      transactions.push({ date, desc: desc || "(no description)", amountCents, fitId, trnType: leaf(block, "TRNTYPE").toUpperCase() });
    }
    const currency = leaf(src, "CURDEF") || null;
    return { transactions, currency, skipped };
  }

  // The statement as the CSV importer's table: a header row and one row per
  // transaction, ISO dates and signed decimal amounts, so every later step
  // (duplicates, categories, the preview) is the one CSV already has.
  export const OFX_HEADERS = ["Date", "Description", "Amount", "FITID"];
  export function ofxToRows(stmt: OfxStatement) {
    return stmt.transactions.map((t) => [
      t.date,
      t.desc,
      (t.amountCents < 0 ? "-" : "") + (Math.abs(t.amountCents) / 100).toFixed(2),
      t.fitId,
    ]);
  }
