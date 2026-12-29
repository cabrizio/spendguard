import { NextResponse, type NextRequest } from "next/server";
import { invitationCookie } from "../../invitations/cookie";
import { isConfigured } from "@/lib/supabase/config";
import { routeClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  // A relative redirect keeps the same cookie origin even behind a proxy.
  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: "/auth?retry=1" },
  });
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  if (!code || !isConfigured()) return response;
  try {
    const { auth } = routeClient(request, response);
    const { data, error } = await auth.exchangeCodeForSession(code);
    if (!error && data.user?.email_confirmed_at) {
      response.headers.set(
        "Location",
        request.cookies.has(invitationCookie)
          ? "/invitations/accept"
          : "/households",
      );
    }
  } catch {
    // Keep the generic retry redirect and never log the callback URL.
  }
  return response;
}
