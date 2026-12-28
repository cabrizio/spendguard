import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";

// Pass just the public client settings to Next. Never persist CLI credentials.
const local = JSON.parse(
  execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" }),
);
assert.equal(local.API_URL, "http://127.0.0.1:54321");
assert.ok(local.PUBLISHABLE_KEY?.startsWith("sb_publishable_"));

const server = spawn(
  "next",
  ["dev", "--hostname", "127.0.0.1", "--port", "3000"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.PUBLISHABLE_KEY,
    },
  },
);
server.on("exit", (code) => process.exit(code ?? 1));
