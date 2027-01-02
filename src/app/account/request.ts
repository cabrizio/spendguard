import { NextResponse, type NextRequest } from "next/server.js";
import { isUuid } from "../../lib/budget.ts";
import { routeClient } from "../../lib/supabase/server.ts";

type Client = ReturnType<typeof routeClient>;
type Schema<T> = {
  fields: readonly string[];
  // Validate required fields, action-specific combinations and nested records.
  parse: (body: Record<string, unknown>) => T | null;
};
type Outcome =
  { unchanged: true } | { data: unknown; error: { code: string } | null };

const errors = {
  400: "invalid_request",
  401: "sign_in_required",
  403: "access_denied",
  405: "method_not_allowed",
  409: "conflict",
  413: "too_large",
  415: "unsupported_format",
  503: "unavailable",
} as const;

function databaseStatus(code: string) {
  switch (code) {
    case "PT400":
    case "23514":
    case "22P02":
    case "22003":
    case "22007":
    case "22008":
      return 400;
    case "PT401":
    case "PGRST301":
      return 401;
    case "42501":
    case "PT403":
      return 403;
    case "PT409":
    case "23505":
      return 409;
    case "PT413":
      return 413;
    case "PT415":
      return 415;
    default:
      return 503;
  }
}

// Account endpoints receive JSON only, including up to 500 reviewed rows.
// Bound actual bytes even when Content-Length is missing or incorrect.
const maxBytes = 1024 * 1024;
async function readBody(request: NextRequest) {
  if (!request.body) return 400;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return 413;
      }
      text += decoder.decode(value, { stream: true });
    }
    const body: unknown = JSON.parse(text + decoder.decode());
    if (!body || typeof body !== "object" || Array.isArray(body)) return 400;
    return body as Record<string, unknown>;
  } catch {
    return 400;
  } finally {
    reader.releaseLock();
  }
}

export async function accountRequest<T>(
  request: NextRequest,
  schema: Schema<T>,
  handle: (context: {
    client: Client;
    userId: string;
    household: string;
    input: T;
  }) => Promise<Outcome>,
  createClient = routeClient,
) {
  // routeClient can refresh or clear multiple cookies even on a failed call.
  const session = new NextResponse(null);
  function headers() {
    session.headers.set("Cache-Control", "private, no-store");
    return session.headers;
  }
  function fail(status: keyof typeof errors, code?: string) {
    return NextResponse.json(
      code ? { error: errors[status], code } : { error: errors[status] },
      { status, headers: headers() },
    );
  }

  if (request.method !== "POST") {
    session.headers.set("Allow", "POST");
    return fail(405);
  }
  const host = request.headers.get("host");
  if (
    !host ||
    request.headers.get("origin") !== request.nextUrl.protocol + "//" + host
  )
    return fail(403);
  const type = request.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (type !== "application/json") return fail(415);

  try {
    const body = await readBody(request);
    if (typeof body === "number") return fail(body);
    const { household, pageUserId, ...fields } = body;
    if (
      !isUuid(household) ||
      !isUuid(pageUserId) ||
      Object.keys(fields).some((key) => !schema.fields.includes(key))
    )
      return fail(400);
    const input = schema.parse(fields);
    if (input === null) return fail(400);

    const client = createClient(request, session);
    const {
      data: { user },
      error,
    } = await client.auth.getUser();
    if (error)
      return fail(
        error.status && [400, 401, 403].includes(error.status) ? 401 : 503,
      );
    if (!user?.email_confirmed_at) return fail(401);
    if (user.id !== pageUserId) return fail(403);

    // Check current visibility with the caller's JWT. Each RPC must enforce
    // access again because membership can change between these two calls.
    const scope = await client
      .from("households")
      .select("id")
      .eq("id", household)
      .maybeSingle();
    if (scope.error) return fail(databaseStatus(scope.error.code));
    if (scope.data?.id !== household) return fail(403);
    const result = await handle({ client, userId: user.id, household, input });
    if ("unchanged" in result)
      return new NextResponse(null, { status: 204, headers: headers() });
    // Spec 003: the import review no longer matches the household currency.
    if (result.error?.code === "currency") return fail(409, "currency");
    if (result.error) return fail(databaseStatus(result.error.code));
    return NextResponse.json(result.data, { headers: headers() });
  } catch {
    return fail(503);
  }
}
