  // Bills as a calendar file (review §4.4): an iCalendar (.ics, RFC 5545)
  // file with one all-day event per bill in the window, for Google Calendar,
  // Apple Calendar or Outlook. Notifications reach one device; a calendar
  // reaches every device the household already uses.
  //
  // One event per occurrence rather than a repeat rule: the app's dates
  // already include what a rule can't say (holiday shifts, skipped and
  // moved occurrences, amounts that change through the year), so the file
  // matches the app exactly. The UID is the occurrence id, so importing a
  // newer file updates events rather than doubling them.
  //
  // Pure: flows in, text out. The caller supplies the clock and the money
  // format.

  export interface IcsEvent {
    uid: string;
    /** Local calendar date of the all-day event. */
    date: Date;
    summary: string;
    description?: string;
  }

  const pad = (n: number) => String(n).padStart(2, "0");
  const icsDate = (d: Date) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const icsStamp = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

  // TEXT values escape backslash, semicolon, comma and newlines (§3.3.11).
  export function icsEscape(s: unknown) {
    return String(s == null ? "" : s)
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r\n|\r|\n/g, "\\n");
  }
  // Lines longer than 75 octets fold onto continuation lines that start with a
  // space (§3.1). Count UTF-8 bytes, and never split a character.
  export function icsFold(line: string) {
    const enc = new TextEncoder();
    if (enc.encode(line).length <= 75) return line;
    const out = [];
    let cur = "", curBytes = 0;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      const limit = out.length === 0 ? 75 : 74; // continuation lines lose one to the space
      if (curBytes + b > limit) {
        out.push(cur);
        cur = "";
        curBytes = 0;
      }
      cur += ch;
      curBytes += b;
    }
    out.push(cur);
    return out.join("\r\n ");
  }

  export function buildIcs(events: IcsEvent[], { calName = "CashFlow bills", now = new Date() } = {}) {
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//CashFlow//Bills//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:" + icsEscape(calName),
    ];
    const stamp = icsStamp(now);
    events.forEach((ev) => {
      const end = new Date(ev.date.getFullYear(), ev.date.getMonth(), ev.date.getDate() + 1);
      lines.push(
        "BEGIN:VEVENT",
        "UID:" + icsEscape(ev.uid),
        "DTSTAMP:" + stamp,
        "DTSTART;VALUE=DATE:" + icsDate(ev.date),
        "DTEND;VALUE=DATE:" + icsDate(end),
        "SUMMARY:" + icsEscape(ev.summary),
      );
      if (ev.description) lines.push("DESCRIPTION:" + icsEscape(ev.description));
      // Free, not busy: a bill doesn't take up the day.
      lines.push("TRANSP:TRANSPARENT", "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return lines.map(icsFold).join("\r\n") + "\r\n";
  }

  // The occurrences to put in the file: expenses (and income, if asked) dated
  // from `from` for `days` days, across every year in `yearFlows` (projected
  // years included, when the caller passes the forecast). Paid and skipped
  // occurrences are left out: they need no reminder.
  export function billEventsFromFlows(yearFlows: Record<string, any[]>, {
    from, days = 365, completed = {}, includeIncome = false, format = (c) => (c / 100).toFixed(2), uidDomain = "cashflow.app",
  }: { from: Date; days?: number; completed?: Record<string, boolean>; includeIncome?: boolean; format?: (cents: number) => string; uidDomain?: string }) {
    const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const end = new Date(start);
    end.setDate(end.getDate() + days);
    const out: IcsEvent[] = [];
    Object.keys(yearFlows || {}).forEach((year) => {
      (yearFlows[year] || []).forEach((ev) => {
        if (!ev || ev.skipped) return;
        const isBill = ev.type === "expense";
        const isIncome = ev.type === "income";
        if (!isBill && !(includeIncome && isIncome)) return;
        if (completed[ev.id]) return;
        const d = new Date(Number(year), ev.month, ev.day);
        if (d < start || d >= end) return;
        const amt = Number.isFinite(ev.amount) ? format(Math.abs(ev.amount)) : "";
        out.push({
          uid: `${ev.id}@${uidDomain}`,
          date: d,
          summary: `${isIncome ? "\u2B07 " : ""}${ev.desc || (isIncome ? "Income" : "Bill")}${amt ? " \u2014 " + amt : ""}`,
          description: [ev.category ? "Category: " + ev.category : "", ev.projected ? "Projected from your repeating entries." : "", "From CashFlow."]
            .filter(Boolean).join("\n"),
        });
      });
    });
    return out.sort((a, b) => a.date.getTime() - b.date.getTime() || a.summary.localeCompare(b.summary));
  }
