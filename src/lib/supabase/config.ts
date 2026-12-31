import { publishableKey, supabaseUrl } from "../env.ts";

// 004: server-only names, read at request time. The browser never talks to
// Supabase directly, so nothing here is inlined into a client bundle.
export function isConfigured() {
  return Boolean(
    supabaseUrl() && publishableKey()?.startsWith("sb_publishable_"),
  );
}

export function supabaseConfig() {
  if (!isConfigured()) {
    throw new Error(
      "Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env.local.",
    );
  }
  return { url: supabaseUrl()!, key: publishableKey()! };
}
