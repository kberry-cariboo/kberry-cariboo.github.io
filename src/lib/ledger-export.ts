// The whole year's ledger as a spreadsheet: every dated event in the flow,
// in order, with the running balance. The other CSV buttons each export one
// view (a month, a report, a plan); this is the one a person takes to a
// spreadsheet or an accountant, reachable from the command palette.
//
// Dates are ISO (YYYY-MM-DD) because every spreadsheet reads them as dates,
// whatever the household's display format. Amounts are plain dollars with no
// currency symbol or grouping, for the same reason.
import { centsToDollars } from "./migrate.js";
import { isInflowEvent } from "./dates.js";
import type { Account, FlowEvent } from "../types.js";

export const LEDGER_HEADERS = ["Date", "Description", "Category", "Account", "Income", "Expense", "Balance"];

type LedgerEvent = Pick<FlowEvent, "date" | "desc" | "category" | "accountId" | "type" | "transferDirection" | "amount" | "projected"> & { balance: number };

const iso = (d: Date) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

export function ledgerRows(flow: LedgerEvent[], accounts: Pick<Account, "id" | "name">[] = []): (string | number)[][] {
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  return flow
    .filter((ev) => ev.date && !ev.projected)
    .map((ev) => {
      const inflow = isInflowEvent(ev);
      return [
        iso(ev.date),
        ev.desc || "",
        ev.category || "",
        names.get(ev.accountId) || "",
        inflow ? centsToDollars(ev.amount) : "",
        inflow ? "" : centsToDollars(ev.amount),
        centsToDollars(ev.balance),
      ];
    });
}
