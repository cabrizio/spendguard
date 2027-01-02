import type { NextRequest } from "next/server";
import { cashCommand, runCashCommand } from "@/lib/supabase/cash-flow";
import { accountRequest } from "../request";

function write(request: NextRequest) {
  return accountRequest(
    request,
    {
      fields: [
        "action",
        "requestId",
        "id",
        "date",
        "month",
        "cents",
        "kind",
        "description",
        "expectedVersion",
        "revision",
        "today",
      ],
      parse: (fields) => cashCommand.safeParse(fields).data ?? null,
    },
    runCashCommand,
  );
}

// Route unsupported methods through the guard for private 405s and Allow: POST.
export {
  write as POST,
  write as GET,
  write as HEAD,
  write as PUT,
  write as PATCH,
  write as DELETE,
  write as OPTIONS,
};
