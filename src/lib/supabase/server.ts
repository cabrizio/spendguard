import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import type { Database } from "./database.types";
import { supabaseConfig } from "./config.ts";
import { secureCookies } from "../origin.ts";

// Return the same response from the route so refreshed cookies and cache headers survive.
export function routeClient(request: NextRequest, response: NextResponse) {
  const { url, key } = supabaseConfig();
  response.headers.set("Cache-Control", "private, no-store");
  return createServerClient<Database>(url, key, {
    cookieOptions: {
      httpOnly: true,
      sameSite: "lax",
      secure: secureCookies(request),
    },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookies, headers) {
        for (const { name, value, options } of cookies) {
          response.cookies.set(name, value, options);
        }
        for (const [name, value] of Object.entries(headers)) {
          response.headers.set(name, value);
        }
      },
    },
  });
}
