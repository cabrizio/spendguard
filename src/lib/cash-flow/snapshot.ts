import { z } from "zod";
import { isMonth, isPurchaseDate, isUuid } from "../budget.ts";
import { parseWireCents } from "./input.ts";
import { Constants } from "../supabase/database.types.ts";

// Database types describe RPC arguments, but jsonb results are only Json.
// Validate the wire shape before handing any private data to a page or route.
export const uuid = z.string().refine(isUuid).toLowerCase();
export const date = z.string().refine(isPurchaseDate);
const month = z.string().refine(isMonth);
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
const snapshot = z.strictObject({
  ...stamp,
  household: uuid,
  cashCents: cents,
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
});
export type CashSnapshot = z.infer<typeof snapshot>;
export type CashStatement = z.infer<typeof monthlyStatement>;
export type CashRow = z.infer<typeof row>;

// The server adapter and the browser must agree about default statements.
export function parseSnapshot(
  data: unknown,
  household: string,
  selection: CashQuery,
): CashSnapshot | null {
  const result = snapshot.safeParse(data);
  if (!result.success || result.data.household !== household) return null;
  const period = result.data.statement;
  if (selection.view === "statement") {
    const requestedMonth = selection.month ?? result.data.today.slice(0, 7);
    if (
      period?.month !== requestedMonth ||
      period.page !== (selection.page ?? 1)
    )
      return null;
  } else if (period) return null;
  return result.data;
}

export const preview = z.strictObject({
  ...stamp,
  currentCents: cents,
  proposedCents: cents,
  version,
});
export const receipt = z.strictObject({
  key: uuid,
  requestId: uuid,
  version: version.min(1).nullable(),
});
