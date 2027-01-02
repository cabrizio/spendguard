// T029/T030 wire shapes shared by embedded and live database tests.
import { randomBytes, randomUUID as uuid } from "node:crypto";

export function selection(kind = "expense", cents = "2505") {
  return {
    id: uuid(),
    sourceToken: randomBytes(32).toString("hex"),
    date: "2024-04-01",
    cents,
    distinct: false,
    kind,
    ...(kind === "expense"
      ? { category: "Groceries", payee: "Market" }
      : { description: "Payroll" }),
  };
}

export function candidate({ sourceToken, date, kind, cents }) {
  return {
    rowId: uuid(),
    sourceToken,
    date,
    direction: kind === "expense" ? "debit" : "credit",
    cents,
  };
}

// The confirm_import RPC payload.
export function confirmation(
  { revision, today },
  rows,
  candidateCount = rows.length,
) {
  return { requestId: uuid(), revision, today, candidateCount, rows };
}

// The route command adds the currency the review was parsed in (spec 003).
// The route strips it before calling confirm_import.
export function confirmCommand(
  stamp,
  rows,
  candidateCount = rows.length,
  currency = "USD",
) {
  return { ...confirmation(stamp, rows, candidateCount), currency };
}
