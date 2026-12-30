import type { NextRequest } from "next/server";
import { importCommand } from "@/lib/cash-flow/import";
import { confirmImport } from "@/lib/supabase/cash-import";
import { accountRequest } from "../../request";

function handle(request: NextRequest) {
  return accountRequest(
    request,
    {
      fields: Object.keys(importCommand.shape),
      parse: (fields) => importCommand.safeParse(fields).data ?? null,
    },
    confirmImport,
  );
}

export {
  handle as POST,
  handle as GET,
  handle as HEAD,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
  handle as OPTIONS,
};
