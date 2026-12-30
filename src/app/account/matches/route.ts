import type { NextRequest } from "next/server";
import { matchQuery } from "@/lib/cash-flow/import";
import { matchImport } from "@/lib/supabase/cash-import";
import { accountRequest } from "../request";

function handle(request: NextRequest) {
  return accountRequest(
    request,
    {
      fields: Object.keys(matchQuery.shape),
      parse: (fields) => matchQuery.safeParse(fields).data ?? null,
    },
    matchImport,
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
