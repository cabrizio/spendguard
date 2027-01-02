import type { NextRequest } from "next/server";
import { guardHousehold } from "@/lib/security/guard";
import { runVaultCommand, vaultCommand } from "@/lib/supabase/vaults";

// 003 T025: vault commands with stable IDs, expected versions and safe reason
// codes (contracts/vaults.md "POST /vaults/write").
function write(request: NextRequest) {
  return guardHousehold(
    request,
    {
      fields: [
        "action",
        "requestId",
        "id",
        "vault",
        "move",
        "name",
        "category",
        "targetCents",
        "targetOn",
        "startingCents",
        "date",
        "amountCents",
        "note",
        "expectedVersion",
        "disposition",
        "holdingCents",
      ],
      parse: (fields) => vaultCommand.safeParse(fields).data ?? null,
    },
    runVaultCommand,
  );
}

export {
  write as POST,
  write as GET,
  write as HEAD,
  write as PUT,
  write as PATCH,
  write as DELETE,
  write as OPTIONS,
};
