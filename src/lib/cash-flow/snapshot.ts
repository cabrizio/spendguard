import { z } from "zod";
import { isMonth, isPurchaseDate, isUuid } from "../budget.ts";
import { forecastNextMonth } from "./forecast.ts";
import { parseWireCents } from "./input.ts";
import { Constants } from "../supabase/database.types.ts";

// Database types describe RPC arguments, but jsonb results are only Json.
// Validate the wire shape before handing any private data to a page or route.
export const uuid = z.string().refine(isUuid).toLowerCase();
export const date = z.string().refine(isPurchaseDate);
export const month = z.string().refine(isMonth);
const page = z.int().min(1).max(99999999);
export const version = z.int().min(0).max(2147483647);
const revision = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
export const stamp = { today: date, revision };
export const openingCents = z
  .string()
  .refine((value) => parseWireCents(value, "opening") !== null);
// Aggregate amounts can exceed both the single-entry limit and MAX_SAFE_INTEGER.
export const cents = z.string().regex(/^(0|-?[1-9]\d*)$/);
const unsigned = z.string().regex(/^(0|[1-9]\d*)$/);

const summary = z.strictObject({ view: z.literal("summary") });
const statement = z.strictObject({
  view: z.literal("statement"),
  month: month.optional(),
  page: page.optional(),
});
const scope = { pageUserId: uuid, household: uuid, ...stamp };
const known = z
  .discriminatedUnion("view", [summary.extend(scope), statement.extend(scope)])
  .optional();
export const cashQuery = z.discriminatedUnion("view", [
  summary.extend({ known }),
  statement.extend({ known }),
]);
export type CashQuery = z.infer<typeof cashQuery>;

const entry = {
  id: uuid,
  date,
  version: version.min(1),
  canEdit: z.boolean(),
  author: z.string().regex(/^(you|owner|member [0-9a-f]{8})$/),
  runningCents: cents,
};
export const incomeKind = z.enum(["salary", "extra"]);
const row = z.discriminatedUnion("kind", [
  z.strictObject({
    ...entry,
    kind: z.literal("expense"),
    payee: z.string(),
    category: z.enum(Constants.public.Enums.budget_category),
    changeCents: z.string().regex(/^-[1-9]\d{0,8}$/),
  }),
  z.strictObject({
    ...entry,
    kind: incomeKind,
    description: z.string().nullable(),
    changeCents: z.string().regex(/^[1-9]\d{0,8}$/),
  }),
  // 003: money moved into a vault leaves the account, out of it returns.
  z.strictObject({
    ...entry,
    kind: z.literal("transfer"),
    vaultName: z.string().min(1).max(60),
    direction: z.enum(["in", "out"]),
    description: z.string().nullable(),
    changeCents: z.string().regex(/^-?[1-9]\d{0,8}$/),
  }),
]);
const period = {
  month,
  page,
  end: date,
  hasMore: z.boolean(),
  rows: z.array(row).max(25),
  salaryCents: unsigned,
  extraCents: unsigned,
  incomeCents: unsigned,
  expensesCents: unsigned,
};
const monthlyStatement = z.discriminatedUnion("beforeOpening", [
  z.strictObject({
    ...period,
    beforeOpening: z.literal(false),
    start: date,
    openingCents: cents,
    closingCents: cents,
  }),
  z.strictObject({
    ...period,
    beforeOpening: z.literal(true),
    start: z.null(),
    openingCents: z.null(),
    closingCents: z.null(),
    rows: z.array(row).length(0),
    hasMore: z.literal(false),
  }),
]);
// Owner estimates. Unset means no row: null cents and version 0.
export const expectationCents = z
  .string()
  .refine((value) => parseWireCents(value, "expectation") !== null);
const expectation = z
  .strictObject({ month, cents: expectationCents.nullable(), version })
  .refine((entry) => (entry.cents === null) === (entry.version === 0));
const expectations = z.strictObject({
  current: expectation,
  next: expectation,
});
const actuals = { salaryCents: unsigned, expensesCents: unsigned };

// Raw forecast inputs from cash_snapshot. Only the server sees this shape.
const monthTotal = z.strictObject({ month, expensesCents: unsigned });
const forecastInputs = z.strictObject({
  historyStart: date.nullable(),
  months: z.tuple([monthTotal, monthTotal, monthTotal]),
  current: z.strictObject({ month, ...actuals }),
  expectations,
});

// The six outputs from forecast.ts plus the inputs a reader needs to explain
// them. This is the wire shape the route and browser share.
const span = z.strictObject({ month, start: date, end: date });
const source = span.extend({
  complete: z.boolean(),
  cents: unsigned.nullable(),
});
const estimate = z.union([
  z.strictObject({ cents, missing: z.tuple([]) }),
  z.strictObject({
    cents: z.null(),
    missing: z
      .array(z.enum(["history", "currentSalary", "nextSalary"]))
      .min(1)
      .max(3),
  }),
]);
const forecast = z.strictObject({
  current: span,
  target: span,
  sources: z.tuple([source, source, source]),
  expectations,
  actuals: z.strictObject(actuals),
  spending: estimate,
  net: estimate,
  salaryDue: estimate,
  spendingLeft: estimate,
  opening: estimate,
  closing: estimate,
});

const snapshot = z.strictObject({
  ...stamp,
  household: uuid,
  cashCents: cents,
  savedCents: unsigned,
  combinedCents: cents,
  opening: z.discriminatedUnion("assumed", [
    z.strictObject({
      assumed: z.literal(true),
      date: date.nullable(),
      cents: z.literal("0"),
      version: z.literal(0),
    }),
    z.strictObject({
      assumed: z.literal(false),
      date,
      cents: openingCents,
      version: version.min(1),
    }),
  ]),
  statement: monthlyStatement.optional(),
  // Present exactly when a statement is, independent of its month and page.
  forecast: forecast.optional(),
});
const databaseSnapshot = snapshot.extend({
  forecast: forecastInputs.optional(),
});
export type CashSnapshot = z.infer<typeof snapshot>;
export type CashForecast = z.infer<typeof forecast>;
export type CashStatement = z.infer<typeof monthlyStatement>;
export type CashRow = z.infer<typeof row>;

// The server adapter and the browser must agree about default statements.
function matchesSelection(
  data: { household: string; today: string; statement?: CashStatement },
  household: string,
  selection: CashQuery,
) {
  if (data.household !== household) return false;
  const period = data.statement;
  if (selection.view === "summary") return !period;
  const requestedMonth = selection.month ?? data.today.slice(0, 7);
  return (
    period?.month === requestedMonth && period.page === (selection.page ?? 1)
  );
}

export function parseSnapshot(
  data: unknown,
  household: string,
  selection: CashQuery,
): CashSnapshot | null {
  const result = snapshot.safeParse(data);
  if (!result.success || !matchesSelection(result.data, household, selection))
    return null;
  const { statement, forecast, today } = result.data;
  // A forecast always describes the household's current month.
  if (!statement !== !forecast) return null;
  if (forecast && forecast.current.month !== today.slice(0, 7)) return null;
  return result.data;
}

// Validate the database's raw inputs, check they describe today's window and
// derive the six outputs once on the server.
export function parseDatabaseSnapshot(
  data: unknown,
  household: string,
  selection: CashQuery,
): CashSnapshot | null {
  const result = databaseSnapshot.safeParse(data);
  if (!result.success || !matchesSelection(result.data, household, selection))
    return null;
  const { forecast: inputs, ...rest } = result.data;
  if (!rest.statement !== !inputs) return null;
  if (!inputs) return rest;
  try {
    const { expectations, current } = inputs;
    const output = forecastNextMonth({
      today: rest.today,
      historyStart: inputs.historyStart,
      cashCents: rest.cashCents,
      monthlyExpensesCents: Object.fromEntries(
        inputs.months.map((entry) => [entry.month, entry.expensesCents]),
      ),
      current: {
        expectedSalaryCents: expectations.current.cents,
        salaryCents: current.salaryCents,
        expensesCents: current.expensesCents,
      },
      nextExpectedSalaryCents: expectations.next.cents,
    });
    if (
      current.month !== output.current.month ||
      expectations.current.month !== output.current.month ||
      expectations.next.month !== output.target.month ||
      inputs.months.some(
        (entry, index) => entry.month !== output.sources[index].month,
      )
    )
      return null;
    return parseSnapshot(
      {
        ...rest,
        forecast: {
          ...output,
          expectations,
          actuals: {
            salaryCents: current.salaryCents,
            expensesCents: current.expensesCents,
          },
        },
      },
      household,
      selection,
    );
  } catch {
    return null;
  }
}

export const preview = z.strictObject({
  ...stamp,
  currentCents: cents,
  proposedCents: cents,
  version,
});
export const receipt = z.strictObject({
  // A payment ID, the household for an opening or YYYY-MM for an expectation.
  key: z.union([uuid, month]),
  requestId: uuid,
  version: version.min(1).nullable(),
});
