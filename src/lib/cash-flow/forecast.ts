import { adjacentMonth, isPurchaseDate } from "../budget.ts";

// Next-month forecast from data-model.md#forecast (FR-010–FR-012).
// Pure and read-only: the household's local date is an input, never the
// clock, and every amount stays an exact integer cent string.

export type Reason = "history" | "currentSalary" | "nextSalary";
export type Estimate =
  { cents: string; missing: [] } | { cents: null; missing: Reason[] };
export type Period = { month: string; start: string; end: string };
export type Source = Period & { complete: boolean; cents: string | null };

export type ForecastInput = {
  /** Household local date, YYYY-MM-DD. */
  today: string;
  /** Earliest opening, expense or income date. Expectations are excluded. */
  historyStart: string | null;
  /** Account total today. May be negative. */
  cashCents: string;
  /** Confirmed expenses per YYYY-MM. An absent month spent nothing. */
  monthlyExpensesCents: Readonly<Record<string, string>>;
  current: {
    /** This month's salary estimate. null when unset, "0" when saved as zero. */
    expectedSalaryCents: string | null;
    /** Salary received this month, excluding extra income. */
    salaryCents: string;
    /** Expenses this month through today. */
    expensesCents: string;
  };
  nextExpectedSalaryCents: string | null;
};

export type Forecast = {
  current: Period;
  target: Period;
  /** The three months before the current month, oldest first. */
  sources: [Source, Source, Source];
  /** Next month's estimated spending: the three-month mean. */
  spending: Estimate;
  /** Next month's expected salary minus estimated spending. */
  net: Estimate;
  /** Salary still due this month, at least zero. */
  salaryDue: Estimate;
  /** Estimated spending still to come this month, at least zero. */
  spendingLeft: Estimate;
  /** Estimated cash at the start of next month. */
  opening: Estimate;
  /** Estimated cash at the end of next month. Negative is a shortfall. */
  closing: Estimate;
};

const order: readonly Reason[] = ["history", "currentSalary", "nextSalary"];
const signed = /^(0|-?[1-9]\d*)$/;
const unsigned = /^(0|[1-9]\d*)$/;

function cents(value: unknown, pattern = unsigned) {
  if (typeof value !== "string" || !pattern.test(value))
    throw new TypeError("Expected canonical integer cents");
  return BigInt(value);
}

function optionalCents(value: unknown) {
  return value === null ? null : cents(value);
}

function localDate(value: unknown) {
  if (!isPurchaseDate(value)) throw new TypeError("Expected a calendar date");
  return value;
}

function period(month: string): Period {
  const [year, index] = month.split("-").map(Number);
  // Day zero of the following month is this month's last day.
  const days = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { month, start: month + "-01", end: month + "-" + days };
}

function shift(month: string, direction: -1 | 1) {
  const next = adjacentMonth(month, direction);
  if (!next) throw new RangeError("Forecast window is out of range");
  return next;
}

function estimate(value: bigint | null, ...reasons: Reason[][]): Estimate {
  const missing = order.filter((reason) =>
    reasons.some((list) => list.includes(reason)),
  );
  return missing.length || value === null
    ? { cents: null, missing }
    : { cents: String(value), missing: [] };
}

const floor = (value: bigint) => (value < 0n ? 0n : value);

export function forecastNextMonth(input: ForecastInput): Forecast {
  const today = localDate(input.today);
  const historyStart =
    input.historyStart === null ? null : localDate(input.historyStart);
  const cash = cents(input.cashCents, signed);
  const history = input.monthlyExpensesCents;
  if (!history || typeof history !== "object")
    throw new TypeError("Expected monthly expense totals");
  for (const value of Object.values(history)) cents(value);
  const expected = optionalCents(input.current.expectedSalaryCents);
  const received = cents(input.current.salaryCents);
  const spent = cents(input.current.expensesCents);
  const nextExpected = optionalCents(input.nextExpectedSalaryCents);

  const month = today.slice(0, 7);
  const third = shift(month, -1);
  const second = shift(third, -1);
  const first = shift(second, -1);
  // Every source month has ended. It is complete when history started on or
  // before its first day. Never substitute an older month for a partial one.
  const sources = [first, second, third].map((source): Source => {
    const dates = period(source);
    const complete = historyStart !== null && historyStart <= dates.start;
    return {
      ...dates,
      complete,
      cents: complete ? String(cents(history[source] ?? "0")) : null,
    };
  }) as Forecast["sources"];

  const noHistory: Reason[] = sources.every((source) => source.complete)
    ? []
    : ["history"];
  const noCurrent: Reason[] = expected === null ? ["currentSalary"] : [];
  const noNext: Reason[] = nextExpected === null ? ["nextSalary"] : [];

  // Round the total once to the nearest cent: (sum + 1) / 3 for sum >= 0.
  const mean = noHistory.length
    ? null
    : (sources.reduce((sum, source) => sum + BigInt(source.cents!), 0n) + 1n) /
      3n;
  // Extra income is already in cash. It never reduces salary due or recurs.
  const salaryDue = expected === null ? null : floor(expected - received);
  // An overrun never adds back: the remaining amount floors at zero.
  const spendingLeft = mean === null ? null : floor(mean - spent);
  const net =
    mean === null || nextExpected === null ? null : nextExpected - mean;
  const opening =
    salaryDue === null || spendingLeft === null
      ? null
      : cash + salaryDue - spendingLeft;
  const closing = opening === null || net === null ? null : opening + net;

  return {
    current: period(month),
    target: period(shift(month, 1)),
    sources,
    spending: estimate(mean, noHistory),
    net: estimate(net, noHistory, noNext),
    salaryDue: estimate(salaryDue, noCurrent),
    spendingLeft: estimate(spendingLeft, noHistory),
    opening: estimate(opening, noHistory, noCurrent),
    closing: estimate(closing, noHistory, noCurrent, noNext),
  };
}
