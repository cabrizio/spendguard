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

export function parseExpense(input: string): number | null {
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

export function summarize(entries: Expense[]) {
  const planned = Object.values(limits).reduce((a, b) => a + b, 0);
  const spent = entries.reduce((sum, item) => sum + item.cents, 0);
  return { planned, spent, remaining: planned - spent };
}
