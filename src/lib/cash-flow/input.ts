import { isPurchaseDate, parseExpense, parseLimit } from "../budget.ts";
export { isMonth as isExpectationMonth } from "../budget.ts";

type AmountKind = "opening" | "payment" | "expectation";

// Parse the original form text. Rounding a floating-point amount would silently
// accept fractional cents. Only an opening balance can represent debt.
export function parseCashAmount(
  value: unknown,
  kind: AmountKind,
): number | null {
  if (typeof value !== "string") return null;
  if (kind === "payment") return parseExpense(value);
  if (kind === "opening" && value.startsWith("-")) {
    const cents = parseLimit(value.slice(1));
    return cents === null || cents === 0 ? cents : -cents;
  }
  return parseLimit(value);
}

export function parseWireCents(
  value: unknown,
  kind: AmountKind,
): number | null {
  if (typeof value !== "string" || !/^(?:0|-?[1-9]\d{0,8})$/.test(value))
    return null;
  if (kind !== "opening" && value.startsWith("-")) return null;
  if (kind === "payment" && value === "0") return null;
  return Number(value);
}

export function isPostedDate(value: unknown, today: string): value is string {
  return isPurchaseDate(value) && isPurchaseDate(today) && value <= today;
}
