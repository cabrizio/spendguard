import type { NextRequest } from "next/server";
import { guardHousehold } from "@/lib/security/guard";
import { loadVaultSnapshot, vaultQuery } from "@/lib/supabase/vaults";

// 003 T024: conditional polling read for /vaults. 204 only for an authorized,
// unchanged scope. Unknown or foreign vaults look like an inaccessible household.
function snapshot(request: NextRequest) {
  return guardHousehold(
    request,
    {
      fields: ["vault", "page", "known"],
      parse: (fields) => vaultQuery.safeParse(fields).data ?? null,
    },
    loadVaultSnapshot,
  );
}

export {
  snapshot as POST,
  snapshot as GET,
  snapshot as HEAD,
  snapshot as PUT,
  snapshot as PATCH,
  snapshot as DELETE,
  snapshot as OPTIONS,
};
