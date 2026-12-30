import { NextResponse, type NextRequest } from "next/server";
import { isPurchaseDate, isUuid, parseExpense } from "@/lib/budget";
import { isConfigured } from "@/lib/supabase/config";
import { Constants } from "@/lib/supabase/database.types";
import { routeClient } from "@/lib/supabase/server";

function respond(status: number) {
  return new NextResponse(null, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function POST(request: NextRequest) {
  if (
    request.headers.get("origin") !==
    request.nextUrl.protocol + "//" + request.headers.get("host")
  )
    return respond(403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return respond(415);
  if (!isConfigured()) return respond(503);
  const body = await request.json().catch(() => null);
  if (!isUuid(body?.household) || !isUuid(body.id)) return respond(400);
  const { action, version } = body;
  if (!["create", "update", "delete"].includes(action)) return respond(400);
  if (
    action !== "create" &&
    (!Number.isInteger(version) || version < 1 || version > 2147483647)
  )
    return respond(400);

  const response = respond(204);
  const client = routeClient(request, response);
  const {
    data: { user },
    error: authError,
  } = await client.auth.getUser();
  if (authError && (!authError.status || authError.status >= 500))
    return respond(503);
  if (!user?.email_confirmed_at) return respond(401);
  // Current editors bind drafts to their original session. Older clients
  // may omit this precondition. Only the verified session grants access.
  if (body.pageUserId !== undefined && body.pageUserId !== user.id)
    return respond(403);

  // The RPCs check membership, ownership, local dates and the stored version
  // under the caller's JWT. Never echo a database error or purchase details.
  const key = { target: body.household, expense_id: body.id };
  function result(error: { code: string } | null) {
    if (!error) return response;
    if (error.code === "PT409") return respond(409);
    if (error.code === "42501") return respond(403);
    if (error.code === "23514") return respond(400);
    return respond(503);
  }
  if (action === "delete") {
    const { error } = await client.rpc("delete_expense", {
      ...key,
      expected_version: version,
    });
    return result(error);
  }
  const category = Constants.public.Enums.budget_category.find(
    (item) => item === body.category,
  );
  const cents =
    typeof body.amount === "string" ? parseExpense(body.amount.trim()) : null;
  const payee = typeof body.payee === "string" ? body.payee.trim() : "";
  if (
    !category ||
    !cents ||
    !payee ||
    [...payee].length > 80 ||
    !isPurchaseDate(body.date)
  )
    return respond(400);
  const purchase = {
    ...key,
    purchase_date: body.date,
    expense_category: category,
    merchant: payee,
    cents,
  };
  const { error } =
    action === "create"
      ? await client.rpc("create_expense", purchase)
      : await client.rpc("update_expense", {
          ...purchase,
          expected_version: version,
        });
  return result(error);
}
