import { connection } from "next/server";
import { isConfigured } from "@/lib/supabase/config";
import { DemoDashboard } from "./demo-dashboard";

// 004 R1: render per request so one image picks up its own Supabase settings.
// The in-memory sample dashboard itself never reads private data.
export default async function Page() {
  await connection();
  return <DemoDashboard signIn={isConfigured()} />;
}
