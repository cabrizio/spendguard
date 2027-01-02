// Spec 003 money rules (data-model.md#value-rules, contracts/currency.md).
// Pure and dependency-free so pages, routes, the PDF parser and tests share
// one implementation. No Intl: ICU output differs between runtimes, and
// aggregate cents can exceed Number.MAX_SAFE_INTEGER, so everything is bigint.
import type { Database } from "./supabase/database.types.ts";

export type Currency = Database["public"]["Enums"]["household_currency"];
export type MoneyError = "format" | "decimal-separator" | "precision" | "range";
export type AmountRules = { allowNegative?: boolean; allowZero?: boolean };

const nbsp = " ";
// Per-value bound shared by both currencies: 9,999,999.99 units.
const maxCents = 999999999;

const styles = {
  USD: { group: ",", decimal: "." },
  EUR: { group: ".", decimal: "," },
} as const;

function group(units: bigint, separator: string) {
  const digits = units.toString();
  let result = "";
  for (let end = digits.length; end > 0; end -= 3)
    result =
      digits.slice(Math.max(0, end - 3), end) +
      (result ? separator + result : "");
  return result;
}

export function formatMoney(
  cents: string | number | bigint,
  currency: Currency,
  { sign, wholeUnits }: { sign?: "always"; wholeUnits?: "drop-zero" } = {},
) {
  const value = BigInt(cents);
  const magnitude = value < 0n ? -value : value;
  const { group: separator, decimal } = styles[currency];
  const fraction = magnitude % 100n;
  const number =
    group(magnitude / 100n, separator) +
    (wholeUnits === "drop-zero" && fraction === 0n
      ? ""
      : decimal + String(fraction).padStart(2, "0"));
  const prefix = value < 0n ? "-" : sign === "always" && value > 0n ? "+" : "";
  return currency === "USD"
    ? prefix + "$" + number
    : prefix + number + nbsp + "€";
}

// USD keeps the exact input rules of specs 001 and 002: digits and a decimal
// point only. EUR accepts a comma for cents and a dot only in thousands groups.
const patterns = {
  USD: { valid: /^(\d+)(?:\.(\d+))?$/, grouped: null },
  EUR: {
    valid: /^(\d+)(?:,(\d+))?$/,
    grouped: /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/,
  },
} as const;

export function parseMoneyInput(
  text: string,
  currency: Currency,
  { allowNegative = false, allowZero = false }: AmountRules = {},
): { cents: number; error?: never } | { error: MoneyError; cents?: never } {
  let body = text.trim();
  const negative = allowNegative && body.startsWith("-");
  if (negative) body = body.slice(1);
  const { valid, grouped } = patterns[currency];
  if (grouped?.test(body)) body = body.replaceAll(".", "");
  const match = valid.exec(body);
  if (!match) {
    // A dot that is not a thousands separator is a decimal point in the
    // wrong style. Point to the comma instead of a generic format error.
    if (currency === "EUR" && /^\d+(?:\.\d+)+$/.test(body))
      return { error: "decimal-separator" };
    return { error: "format" };
  }
  const [, whole, fraction = ""] = match;
  if (fraction.length > 2) return { error: "precision" };
  if (whole.length > 7) return { error: "range" };
  const magnitude = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (magnitude > maxCents || (magnitude === 0 && !allowZero))
    return { error: "range" };
  return { cents: negative && magnitude ? -magnitude : magnitude };
}

// Prefill for edit forms. Never grouped, so it always parses back unchanged.
export function moneyInputValue(cents: number | bigint, currency: Currency) {
  return canonicalAmount(cents).replace(".", styles[currency].decimal);
}

// The canonical decimal sent to routes that validate with parseExpense and
// parseLimit ("1234.56").
export function canonicalAmount(cents: number | bigint) {
  const value = BigInt(cents);
  const magnitude = value < 0n ? -value : value;
  return (
    (value < 0n ? "-" : "") +
    magnitude / 100n +
    "." +
    String(magnitude % 100n).padStart(2, "0")
  );
}

export function currencyLabel(currency: Currency) {
  return currency;
}

// USD keeps the messages specs 001 and 002 already show for each field.
export function moneyHint(
  error: MoneyError,
  currency: Currency,
  { allowNegative = false, allowZero = false }: AmountRules = {},
) {
  const max = formatMoney(maxCents, currency);
  if (currency === "USD") {
    if (allowNegative)
      return `Enter between -${max} and ${max} with at most two decimal places.`;
    if (allowZero)
      return `Enter $0 to ${max} with at most two decimal places. Use digits and a decimal point only.`;
    return `Enter $0.01 to ${max} with at most two decimal places.`;
  }
  if (error === "decimal-separator")
    return "Use a comma for cents, e.g. 25,05.";
  if (error === "format") return "Enter an amount like 1.234,56.";
  if (error === "precision") return "Use at most two decimal places.";
  if (allowNegative) return `Enter between -${max} and ${max}.`;
  return `Enter ${formatMoney(allowZero ? 0 : 1, currency, {
    wholeUnits: "drop-zero",
  })} to ${max}.`;
}
