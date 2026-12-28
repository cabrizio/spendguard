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
