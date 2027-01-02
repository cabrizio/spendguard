import { isPurchaseDate } from "../budget.ts";
import {
  parseMoneyInput,
  type AmountRules,
  type Currency,
  type MoneyError,
} from "../money.ts";
export { isMonth as isExpectationMonth } from "../budget.ts";

type AmountKind = "opening" | "payment" | "expectation";

// Only an opening balance can represent debt. A payment must be positive.
export const cashAmountRules: Record<AmountKind, AmountRules> = {
  opening: { allowNegative: true, allowZero: true },
  payment: {},
  expectation: { allowZero: true },
};

// Parse the original form text in the household's style. Rounding a
// floating-point amount would silently accept fractional cents. Callers trim;
// surrounding whitespace here is a format error, as before spec 003.
export function parseCashInput(
  value: unknown,
  kind: AmountKind,
  currency: Currency,
): { cents: number; error?: never } | { error: MoneyError; cents?: never } {
  if (typeof value !== "string" || value !== value.trim())
    return { error: "format" };
  return parseMoneyInput(value, currency, cashAmountRules[kind]);
}

export function parseCashAmount(
  value: unknown,
  kind: AmountKind,
  currency: Currency,
): number | null {
  return parseCashInput(value, kind, currency).cents ?? null;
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
