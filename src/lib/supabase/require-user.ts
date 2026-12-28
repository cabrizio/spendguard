import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import { isConfigured, supabaseConfig } from "./config";
import type { Database } from "./database.types";

export const requireUser = cache(async function requireUser() {
  const jar = await cookies();
  if (!isConfigured()) redirect("/auth");
  const { url, key } = supabaseConfig();
  const client = createServerClient<Database>(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: () => {
        /* Proxy owns refresh cookies. */
      },
    },
  });
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user?.email_confirmed_at) redirect("/auth");
  return { client, user };
});
