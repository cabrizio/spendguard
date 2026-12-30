import type { NextRequest } from "next/server";
import { cashQuery, loadCashSnapshot } from "@/lib/supabase/cash-flow";
import { accountRequest } from "../request";

function snapshot(request: NextRequest) {
  return accountRequest(
    request,
    {
      fields: ["view", "month", "page", "known"],
      parse: (fields) => cashQuery.safeParse(fields).data ?? null,
    },
    loadCashSnapshot,
  );
}

// Route unsupported methods through the guard for private 405s and Allow: POST.
export {
  snapshot as POST,
  snapshot as GET,
  snapshot as HEAD,
  snapshot as PUT,
  snapshot as PATCH,
  snapshot as DELETE,
  snapshot as OPTIONS,
};
