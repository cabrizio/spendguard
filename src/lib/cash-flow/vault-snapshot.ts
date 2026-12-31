import { z } from "zod";
import { Constants } from "../supabase/database.types.ts";
import { cents, date, stamp, uuid, version } from "./snapshot.ts";
import { vaultProgress } from "./vaults.ts";

// Wire shapes for /vaults (contracts/vaults.md). Validate every jsonb result
// before it reaches a page or route.
const unsigned = z.string().regex(/^(0|[1-9]\d*)$/);
const amount = z.string().regex(/^[1-9]\d{0,8}$/);
const author = z.string().regex(/^(you|owner|member [0-9a-f]{8})$/);
export const vaultCategory = z.enum(Constants.public.Enums.goal_vault_category);

const selection = {
  vault: uuid.optional(),
  page: z.int().min(1).max(99999999).optional(),
};
export const vaultQuery = z
  .strictObject({
    ...selection,
    known: z
      .strictObject({
        ...selection,
        ...stamp,
        pageUserId: uuid,
        household: uuid,
      })
      .optional(),
  })
  .refine((q) => q.page === undefined || q.vault !== undefined);
export type VaultQuery = z.infer<typeof vaultQuery>;

const can = z.strictObject({
  moveIn: z.boolean(),
  moveOut: z.boolean(),
  payFrom: z.boolean(),
  edit: z.boolean(),
  close: z.boolean(),
  reopen: z.boolean(),
  delete: z.boolean(),
});
const vault = z.strictObject({
  id: uuid,
  version: version.min(1),
  name: z.string().min(1).max(60),
  category: vaultCategory,
  status: z.enum(["open", "closed"]),
  targetCents: amount,
  targetOn: date.nullable(),
  startingCents: unsigned,
  startingOn: date,
  holdingCents: cents,
  closeDisposition: z.enum(["returned", "released"]).nullable(),
  createdBy: author,
  can,
});
const historyRow = z.strictObject({
  kind: z.enum(["starting", "move", "purchase", "closing"]),
  id: uuid,
  version: version.min(1),
  date,
  direction: z.enum(["in", "out"]),
  amountCents: amount,
  holdingAfterCents: cents,
  note: z.string().nullable(),
  disposition: z.enum(["returned", "released"]).nullable(),
  canEdit: z.boolean(),
  author,
});
const raw = z.strictObject({
  ...stamp,
  household: uuid,
  accountCents: cents,
  savedCents: unsigned,
  combinedCents: cents,
  openCount: z.int().min(0).max(20),
  openLimit: z.literal(20),
  vaults: z.array(vault).max(1000),
  detail: z
    .strictObject({
      vault: uuid,
      page: z.int().min(1),
      hasMore: z.boolean(),
      rows: z.array(historyRow).max(25),
    })
    .optional(),
});

export type VaultHistoryRow = z.infer<typeof historyRow>;
export type Vault = z.infer<typeof vault> & ReturnType<typeof vaultProgress>;
export type VaultSnapshot = Omit<z.infer<typeof raw>, "vaults"> & {
  vaults: Vault[];
};

// Add progress computed from exact cents and the household's local today.
export function parseVaultSnapshot(
  data: unknown,
  household: string,
  query: Omit<VaultQuery, "known">,
): VaultSnapshot | null {
  // Accept an already-parsed snapshot (server render) by dropping derived fields.
  const derived = [
    "percent",
    "stillToSaveCents",
    "suggestedMonthlyCents",
    "reached",
    "targetPassed",
  ];
  const input =
    data &&
    typeof data === "object" &&
    Array.isArray((data as VaultSnapshot).vaults)
      ? {
          ...(data as VaultSnapshot),
          vaults: (data as VaultSnapshot).vaults.map((v) =>
            Object.fromEntries(
              Object.entries(v).filter(([key]) => !derived.includes(key)),
            ),
          ),
        }
      : data;
  const parsed = raw.safeParse(input);
  if (!parsed.success || parsed.data.household !== household) return null;
  if ((query.vault ?? null) !== (parsed.data.detail?.vault ?? null))
    return null;
  const { today } = parsed.data;
  return {
    ...parsed.data,
    vaults: parsed.data.vaults.map((v) => ({
      ...v,
      ...vaultProgress(v.holdingCents, v.targetCents, v.targetOn, today),
    })),
  };
}
