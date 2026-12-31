import { NextResponse, type NextRequest } from "next/server";
import { isConfigured } from "@/lib/supabase/config";
import { routeClient } from "@/lib/supabase/server";

export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  // Next forwards cookies written by proxy to Server Components on this request.
  // Authorization is checked again at the database read.
  const user = isConfigured()
    ? (await routeClient(request, response).auth.getUser()).data.user
    : null;
  const onSignInPage = request.nextUrl.pathname === "/auth";
  if (onSignInPage !== Boolean(user?.email_confirmed_at)) return response;

  const destination = onSignInPage ? "/households" : "/auth";
  const redirect = NextResponse.redirect(new URL(destination, request.url));
  redirect.headers.set("Cache-Control", "private, no-store");
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

export const config = {
  matcher: [
    "/households/:path*",
    "/budget/:path*",
    "/expenses",
    "/account",
    "/account/import",
    "/vaults",
    "/invitations",
    "/invitations/accept",
    "/auth",
  ],
};
