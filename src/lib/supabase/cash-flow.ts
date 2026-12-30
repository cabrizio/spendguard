import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isMonth, isPurchaseDate, isUuid } from "../budget.ts";
import { parseWireCents } from "../cash-flow/input.ts";
import { Constants, type Database } from "./database.types.ts";

// Database types describe RPC arguments, but jsonb results are only Json.
// Validate the wire shape before handing any private data to a page or route.
const uuid = z.string().refine(isUuid).toLowerCase();
const date = z.string().refine(isPurchaseDate);
const month = z.string().refine(isMonth);
const page = z.int().min(1).max(99999999);
const version = z.int().min(0).max(2147483647);
const revision = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const stamp = { today: date, revision };
const openingCents = z
  .string()
  .refine((value) => parseWireCents(value, "opening") !== null);
// Aggregate amounts can exceed both the single-entry limit and MAX_SAFE_INTEGER.
const cents = z.string().regex(/^(0|-?[1-9]\d*)$/);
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
const incomeKind = z.enum(["salary", "extra"]);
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
const unchanged = z.strictObject({ unchanged: z.literal(true) });
export type CashSnapshot = z.infer<typeof snapshot>;
export type CashStatement = z.infer<typeof monthlyStatement>;
export type CashRow = z.infer<typeof row>;

const proposal = { date, cents: openingCents };
const payment = {
  id: uuid,
  requestId: uuid,
  date,
  kind: incomeKind,
  cents: z
    .string()
    .refine((value) => parseWireCents(value, "payment") !== null),
  description: z
    .string()
    .refine((text) => [...text.trim()].length <= 80)
    .optional(),
};
export const cashCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("previewOpening"), ...proposal }),
  z.strictObject({
    action: z.literal("setOpening"),
    ...proposal,
    ...stamp,
    requestId: uuid,
    expectedVersion: version,
  }),
  z.strictObject({ action: z.literal("createIncome"), ...payment }),
  z.strictObject({
    action: z.literal("updateIncome"),
    ...payment,
    expectedVersion: version.min(1),
  }),
  z.strictObject({
    action: z.literal("deleteIncome"),
    id: uuid,
    requestId: uuid,
    expectedVersion: version.min(1),
  }),
]);
const preview = z.strictObject({
  ...stamp,
  currentCents: cents,
  proposedCents: cents,
  version,
});
const receipt = z.strictObject({
  key: uuid,
  requestId: uuid,
  version: version.min(1).nullable(),
});
export type CashCommand = z.infer<typeof cashCommand>;
export type OpeningPreview = z.infer<typeof preview>;
export type CashReceipt = z.infer<typeof receipt>;

type Context<T> = {
  client: Pick<SupabaseClient<Database>, "rpc">;
  household: string;
  input: T;
};
function failure(code: string) {
  return { data: null, error: { code } };
}
type Result<T> = { data: T; error: null } | ReturnType<typeof failure>;

export async function loadCashSnapshot({
  client,
  household,
  userId,
  input,
}: Context<CashQuery> & { userId: string }): Promise<
  Result<CashSnapshot> | { unchanged: true }
> {
  const parsed = cashQuery.safeParse(input);
  if (!parsed.success) return failure("PT400");
  const { known, ...selection } = parsed.data;
  // A validator belongs only to its original verified caller and selection.
  // PostgreSQL rechecks membership, local day and revision on every read.
  const conditional =
    known &&
    known.pageUserId === userId &&
    known.household === household &&
    known.view === selection.view &&
    (selection.view === "summary" ||
      (known.view === "statement" &&
        known.month === selection.month &&
        known.page === selection.page));
  try {
    const { data, error } = await client.rpc("cash_snapshot", {
      target: household,
      query: conditional ? parsed.data : selection,
    });
    if (error) return failure(error.code);
    if (data === null) return failure("42501");
    if (conditional && unchanged.safeParse(data).success)
      return { unchanged: true };
    const result = snapshot.safeParse(data);
    if (!result.success || result.data.household !== household)
      return failure("PT503");
    const period = result.data.statement;
    if (selection.view === "statement") {
      const requestedMonth = selection.month ?? result.data.today.slice(0, 7);
      if (
        period?.month !== requestedMonth ||
        period.page !== (selection.page ?? 1)
      )
        return failure("PT503");
    } else if (period) return failure("PT503");
    return { data: result.data, error: null };
  } catch {
    return failure("PT503");
  }
}

const operations = {
  previewOpening: "preview_opening",
  setOpening: "set_opening",
  createIncome: "create_income",
  updateIncome: "update_income",
  deleteIncome: "delete_income",
} as const satisfies Record<
  CashCommand["action"],
  keyof Database["public"]["Functions"]
>;

export async function runCashCommand({
  client,
  household,
  input,
}: Context<CashCommand>): Promise<Result<OpeningPreview | CashReceipt>> {
  const parsed = cashCommand.safeParse(input);
  if (!parsed.success) return failure("PT400");
  const { action, ...command } = parsed.data;
  try {
    const { data, error } = await client.rpc(operations[action], {
      target: household,
      command,
    });
    if (error) return failure(error.code);
    const request = parsed.data;
    if (request.action === "previewOpening") {
      const result = preview.safeParse(data);
      return result.success
        ? { data: result.data, error: null }
        : failure("PT503");
    }
    const result = receipt.safeParse(data);
    const key = request.action === "setOpening" ? household : request.id;
    const nextVersion =
      request.action === "deleteIncome"
        ? null
        : request.action === "createIncome"
          ? 1
          : request.expectedVersion + 1;
    if (
      !result.success ||
      result.data.requestId !== request.requestId ||
      result.data.key !== key ||
      result.data.version !== nextVersion
    )
      return failure("PT503");
    return { data: result.data, error: null };
  } catch {
    // The write may have committed. Never create a replacement request ID.
    return failure("PT503");
  }
}
