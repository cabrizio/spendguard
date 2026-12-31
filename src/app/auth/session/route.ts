import { NextResponse, type NextRequest } from "next/server";
import { isConfigured } from "@/lib/supabase/config";
import { expectedOrigin, isSameOrigin } from "@/lib/origin";
import { routeClient } from "@/lib/supabase/server";

function failure(status: number) {
  return new NextResponse(null, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function POST(request: NextRequest) {
  // 004 R11: APP_ORIGIN is the only trusted origin and redirect base when set.
  if (!isSameOrigin(request)) return failure(403);
  const origin = expectedOrigin(request)!;
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return failure(415);
  if (!isConfigured()) return failure(503);

  const body = await request.json().catch(() => null);
  const action = body?.action;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  if (!["sign-out", "send", "signOutOthers"].includes(action))
    return failure(400);
  if (
    action === "send" &&
    (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
  )
    return failure(400);
  const response = new NextResponse(null, { status: 204 });
  try {
    const client = routeClient(request, response);
    const { auth } = client;
    // 003 FR-018: end every other session. The database session guard denies
    // their saved tokens on the next request, well within one minute.
    if (action === "signOutOthers") {
      const {
        data: { user },
      } = await auth.getUser();
      if (!user?.email_confirmed_at) return failure(401);
      const { error } = await auth.signOut({ scope: "others" });
      if (error) return failure(503);
      await client.rpc("record_sessions_signed_out");
      return response;
    }
    if (action === "sign-out") {
      const { error } = await auth.signOut({ scope: "local" });
      return error ? failure(503) : response;
    }
    const { error } = await auth.signInWithOtp({
      email,
      options: { emailRedirectTo: origin + "/auth/callback" },
    });
    if (error && (error.status === 429 || !error.status || error.status >= 500))
      return failure(503);
    // Keep account-specific provider responses indistinguishable.
    return response;
  } catch {
    return failure(503);
  }
}
