export const limits = {
  Housing: 180000,
  Groceries: 85000,
  Transport: 40000,
  Leisure: 50000,
  Other: 45000,
};
export type Category = keyof typeof limits;
export type Expense = {
  payee: string;
  category: Category;
  cents: number;
  day: number;
};

export function parseLimit(input: string): number | null {
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function parseExpense(input: string): number | null {
  const cents = parseLimit(input);
  return cents === 0 ? null : cents;
}

export function summarize(entries: Expense[]) {
  const planned = Object.values(limits).reduce((a, b) => a + b, 0);
  const spent = entries.reduce((sum, item) => sum + item.cents, 0);
  return { planned, spent, remaining: planned - spent };
}

export function isMonth(value: unknown): value is string {
  return (
    typeof value === "string" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)
  );
}

export function adjacentMonth(month: string, direction: -1 | 1) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + direction);
  const next = date.toISOString().slice(0, 7);
  return isMonth(next) ? next : null;
}

export function householdToday(zone: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function isPurchaseDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

// Aggregate cents can exceed Number.MAX_SAFE_INTEGER.
export function money(cents: string | number | bigint) {
  const value = BigInt(cents);
  const magnitude = value < 0n ? -value : value;
  const dollars = (magnitude / 100n).toLocaleString("en-US");
  return (
    (value < 0n ? "-$" : "$") +
    dollars +
    "." +
    String(magnitude % 100n).padStart(2, "0")
  );
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function spendingStatus(planned: bigint, spent: bigint) {
  const remaining = planned - spent;
  const over = remaining < 0n;
  const amount = money(over ? -remaining : remaining).replace(/\.00$/, "");
  // Only the visual meter is capped. A zero limit has no usable denominator.
  const percent =
    spent === 0n
      ? 0
      : spent >= planned
        ? 100
        : Number((spent * 10000n) / planned) / 100;
  const label =
    remaining === 0n ? "At limit" : amount + (over ? " over" : " left");
  return { label, over, percent };
}
