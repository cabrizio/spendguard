import { NextResponse, type NextRequest } from "next/server.js";
import { isUuid } from "../budget.ts";
import { routeClient } from "../supabase/server.ts";
import { requestKinds, type RequestKind } from "./request-kinds.ts";

// Shared guard for household JSON routes (003 T011, research §8).
//
// Isolation rules this file must keep:
// - A missing and an inaccessible household take the same path: one
//   authorized lookup under the caller's JWT whose empty result produces the
//   denial. Nothing checks existence first, so neither returns earlier.
// - Every denial has the same 403 body. The response is computed before the
//   denial is recorded and never depends on whether recording worked.
// - Only the request kind is recorded, never a household, record or payload.

type Client = ReturnType<typeof routeClient>;
type Schema<T> = {
  fields: readonly string[];
  // Validate required fields, action-specific combinations and nested records.
  parse: (body: Record<string, unknown>) => T | null;
};
// A conflict may carry a safe reason code and one explanatory figure, e.g.
// { reason: "exceeds_account", accountCents: "223495" }. Never raw errors.
export type Outcome =
  | { unchanged: true }
  | {
      data: unknown;
      error: { code: string; body?: Record<string, string> } | null;
    };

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

export function databaseStatus(code: string) {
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

export function kindForPath(pathname: string): RequestKind | null {
  const kind = pathname.replace(/^\/+|\/+$/g, "").replaceAll("/", ".");
  return (requestKinds as readonly string[]).includes(kind)
    ? (kind as RequestKind)
    : null;
}

type DenialClient = { rpc?: (name: string, args: object) => unknown };

// Best effort. Call only after the denied response is fixed.
export async function recordDenial(client: unknown, kind: RequestKind | null) {
  const rpc = (client as DenialClient | null)?.rpc;
  if (!kind || typeof rpc !== "function") return;
  try {
    await rpc.call(client, "record_denial", { kind });
  } catch {
    // Recording must never change what the requester sees.
  }
}

// Household JSON routes receive JSON only, including up to 500 reviewed rows.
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

export async function guardHousehold<T>(
  request: NextRequest,
  schema: Schema<T>,
  handle: (context: {
    client: Client;
    userId: string;
    household: string;
    input: T;
  }) => Promise<Outcome>,
  createClient: (
    request: NextRequest,
    response: NextResponse,
  ) => Client = routeClient,
  kind: RequestKind | null = kindForPath(request.nextUrl.pathname),
) {
  // routeClient can refresh or clear multiple cookies even on a failed call.
  const session = new NextResponse(null);
  function headers() {
    session.headers.set("Cache-Control", "private, no-store");
    return session.headers;
  }
  function fail(status: keyof typeof errors, extra?: Record<string, string>) {
    return NextResponse.json(
      { error: errors[status], ...(status === 409 ? extra : undefined) },
      { status, headers: headers() },
    );
  }
  let client: Client | null = null;
  async function deny() {
    const response = fail(403);
    await recordDenial(client, kind);
    return response;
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

    client = createClient(request, session);
    const {
      data: { user },
      error,
    } = await client.auth.getUser();
    if (error)
      return fail(
        error.status && [400, 401, 403].includes(error.status) ? 401 : 503,
      );
    if (!user?.email_confirmed_at) return fail(401);
    if (user.id !== pageUserId) return deny();

    // Check current visibility with the caller's JWT. Each RPC must enforce
    // access again because membership can change between these two calls.
    const scope = await client
      .from("households")
      .select("id")
      .eq("id", household)
      .maybeSingle();
    if (scope.error) {
      const status = databaseStatus(scope.error.code);
      return status === 403 ? deny() : fail(status);
    }
    if (scope.data?.id !== household) return deny();
    const result = await handle({ client, userId: user.id, household, input });
    if ("unchanged" in result)
      return new NextResponse(null, { status: 204, headers: headers() });
    if (result.error) {
      const status = databaseStatus(result.error.code);
      return status === 403 ? deny() : fail(status, result.error.body);
    }
    return NextResponse.json(result.data, { headers: headers() });
  } catch {
    return fail(503);
  }
}
