import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { date, uuid, version } from "../cash-flow/snapshot.ts";
import {
  parseVaultSnapshot,
  vaultCategory,
  vaultQuery,
  type VaultQuery,
  type VaultSnapshot,
} from "../cash-flow/vault-snapshot.ts";
import type { Database } from "./database.types.ts";

export { vaultQuery, type VaultQuery, type VaultSnapshot };

// Commands for POST /vaults/write (contracts/vaults.md). Amounts are cents
// as decimal strings, validated again in PostgreSQL.
const positive = z.string().regex(/^[1-9]\d{0,8}$/);
const nonNegative = z.string().regex(/^(0|[1-9]\d{0,8})$/);
const name = z
  .string()
  .refine(
    (text) => [...text.trim()].length >= 1 && [...text.trim()].length <= 60,
  );
const note = z
  .string()
  .refine((text) => [...text.trim()].length <= 80)
  .nullable()
  .optional();
const move = {
  requestId: uuid,
  id: uuid,
  vault: uuid,
  date,
  amountCents: positive,
  note,
};
const changed = { requestId: uuid, expectedVersion: version.min(1) };

export const vaultCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("createVault"),
    requestId: uuid,
    id: uuid,
    name,
    category: vaultCategory,
    targetCents: positive,
    targetOn: date.optional(),
    startingCents: nonNegative.optional(),
  }),
  z.strictObject({
    action: z.literal("updateVault"),
    ...changed,
    vault: uuid,
    name: name.optional(),
    category: vaultCategory.optional(),
    targetCents: positive.optional(),
    targetOn: date.nullable().optional(),
    startingCents: nonNegative.optional(),
  }),
  z.strictObject({ action: z.literal("moveIn"), ...move }),
  z.strictObject({ action: z.literal("moveOut"), ...move }),
  z.strictObject({
    action: z.literal("updateMove"),
    ...changed,
    move: uuid,
    date,
    amountCents: positive,
    note,
  }),
  z.strictObject({ action: z.literal("deleteMove"), ...changed, move: uuid }),
  z.strictObject({ action: z.literal("deleteVault"), ...changed, vault: uuid }),
  z.strictObject({
    action: z.literal("closeVault"),
    ...changed,
    vault: uuid,
    disposition: z.enum(["returned", "released"]),
    holdingCents: nonNegative,
  }),
  z.strictObject({ action: z.literal("reopenVault"), ...changed, vault: uuid }),
]);
export type VaultCommand = z.infer<typeof vaultCommand>;

const receipt = z.strictObject({
  requestId: uuid,
  key: uuid,
  version: version.min(1).nullable(),
});
export type VaultReceipt = z.infer<typeof receipt>;
const unchanged = z.strictObject({ unchanged: z.literal(true) });

type Context<T> = {
  client: Pick<SupabaseClient<Database>, "rpc">;
  household: string;
  input: T;
};
type Failure = {
  data: null;
  error: { code: string; body?: Record<string, string> };
};
const failure = (code: string, body?: Record<string, string>): Failure => ({
  data: null,
  error: { code, body },
});
type Result<T> = { data: T; error: null } | Failure;

// Only fixed reason codes and the one figure each explains ever leave here.
const figures: Record<string, string | null> = {
  exceeds_account: "accountCents",
  exceeds_holding: "holdingCents",
  name_taken: null,
  limit_reached: null,
  vault_closed: null,
  vault_has_moves: null,
  closing_move: null,
};
function conflict(error: { code: string; message?: string; details?: string }) {
  if (error.code !== "PT409") return failure(error.code);
  const reason = error.message ?? "";
  if (!(reason in figures)) return failure("PT409", { reason: "stale" });
  const field = figures[reason];
  const figure = error.details ?? "";
  return failure(
    "PT409",
    field && /^(0|[1-9]\d{0,18})$/.test(figure)
      ? { reason, [field]: figure }
      : { reason },
  );
}

export async function loadVaultSnapshot({
  client,
  household,
  userId,
  input,
}: Context<VaultQuery> & { userId: string }): Promise<
  Result<VaultSnapshot> | { unchanged: true }
> {
  const parsed = vaultQuery.safeParse(input);
  if (!parsed.success) return failure("PT400");
  const { known, ...selection } = parsed.data;
  const conditional =
    known &&
    known.pageUserId === userId &&
    known.household === household &&
    known.vault === selection.vault &&
    known.page === selection.page;
  try {
    const { data, error } = await client.rpc("vault_snapshot", {
      target: household,
      query: conditional ? parsed.data : selection,
    });
    if (error) return failure(error.code);
    if (data === null) return failure("42501");
    if (conditional && unchanged.safeParse(data).success)
      return { unchanged: true };
    const result = parseVaultSnapshot(data, household, selection);
    return result ? { data: result, error: null } : failure("PT503");
  } catch {
    return failure("PT503");
  }
}

const operations = {
  createVault: "create_goal_vault",
  updateVault: "update_goal_vault",
  moveIn: "move_goal_vault",
  moveOut: "move_goal_vault",
  updateMove: "update_goal_vault_move",
  deleteMove: "delete_goal_vault_move",
  deleteVault: "delete_goal_vault",
  closeVault: "close_goal_vault",
  reopenVault: "reopen_goal_vault",
} as const satisfies Record<
  VaultCommand["action"],
  keyof Database["public"]["Functions"]
>;

export async function runVaultCommand({
  client,
  household,
  input,
}: Context<VaultCommand>): Promise<Result<VaultReceipt>> {
  const parsed = vaultCommand.safeParse(input);
  if (!parsed.success) return failure("PT400");
  const request = parsed.data;
  const { action, ...fields } = request;
  const command =
    action === "moveIn" || action === "moveOut"
      ? { ...fields, direction: action === "moveIn" ? "in" : "out" }
      : fields;
  try {
    const { data, error } = await client.rpc(operations[action], {
      target: household,
      command,
    });
    if (error) return conflict(error);
    const result = receipt.safeParse(data);
    const key =
      "id" in request
        ? request.id
        : "move" in request
          ? request.move
          : request.vault;
    const nextVersion =
      action === "deleteMove" || action === "deleteVault"
        ? null
        : "expectedVersion" in request
          ? request.expectedVersion + 1
          : 1;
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
