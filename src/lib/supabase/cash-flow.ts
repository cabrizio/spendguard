import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { parseWireCents } from "../cash-flow/input.ts";
import {
  cashQuery,
  preview,
  receipt,
  date,
  expectationCents,
  incomeKind,
  month,
  openingCents,
  parseDatabaseSnapshot,
  stamp,
  uuid,
  version,
  type CashQuery,
  type CashSnapshot,
} from "../cash-flow/snapshot.ts";
import type { Database } from "./database.types.ts";

export {
  cashQuery,
  type CashForecast,
  type CashQuery,
  type CashRow,
  type CashSnapshot,
  type CashStatement,
} from "../cash-flow/snapshot.ts";

const unchanged = z.strictObject({ unchanged: z.literal(true) });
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
    action: z.literal("setExpectation"),
    requestId: uuid,
    month,
    cents: expectationCents,
    expectedVersion: version,
  }),
  z.strictObject({
    action: z.literal("deleteIncome"),
    id: uuid,
    requestId: uuid,
    expectedVersion: version.min(1),
  }),
]);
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
  // Statements opt in to forecast inputs (002 US3) and every view to vault
  // totals (003), so earlier builds keep their original shape. A validator
  // must name the same selection to match.
  const flag =
    selection.view === "statement"
      ? { forecast: true, vaults: true }
      : { vaults: true };
  const query = conditional
    ? { ...selection, ...flag, known: { ...known, ...flag } }
    : { ...selection, ...flag };
  try {
    const { data, error } = await client.rpc("cash_snapshot", {
      target: household,
      query,
    });
    if (error) return failure(error.code);
    if (data === null) return failure("42501");
    if (conditional && unchanged.safeParse(data).success)
      return { unchanged: true };
    const result = parseDatabaseSnapshot(data, household, selection);
    return result ? { data: result, error: null } : failure("PT503");
  } catch {
    return failure("PT503");
  }
}

const operations = {
  previewOpening: "preview_opening",
  setOpening: "set_opening",
  setExpectation: "set_expectation",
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
    const key =
      request.action === "setOpening"
        ? household
        : request.action === "setExpectation"
          ? request.month
          : request.id;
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
