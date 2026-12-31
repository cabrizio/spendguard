import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isConfigured, supabaseConfig } from "@/lib/supabase/config";

// 004 contracts/runtime.md#endpoints: readiness for the deploy gate and the
// external probe. One anonymous call that reads no tables. Report only these
// fields: never an error message, URL or setting.
const timeoutMs = 2000;

async function databaseAnswers() {
  if (!isConfigured()) return false;
  const { url, key } = supabaseConfig();
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const { data, error } = await client
      .rpc("health_check")
      .abortSignal(AbortSignal.timeout(timeoutMs));
    return !error && data === true;
  } catch {
    return false;
  }
}

export async function GET() {
  const ready = await databaseAnswers();
  return Response.json(
    {
      status: ready ? "ready" : "degraded",
      database: ready ? "ok" : "unavailable",
      release: process.env.APP_RELEASE?.trim() || "dev",
    },
    { status: ready ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
