import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { localStepUpKey } from "./local-step-up.mjs";

// Pass just the public client settings to Next. Never persist CLI credentials.
const local = JSON.parse(
  execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" }),
);
assert.equal(local.API_URL, "http://127.0.0.1:54321");
assert.ok(local.PUBLISHABLE_KEY?.startsWith("sb_publishable_"));

// 003: the security outbox reads its mail endpoint from Supabase Vault (the
// database secret store). Point the local stack at Mailpit. Synthetic values
// only; hosted environments set their own secrets and never run this script.
execFileSync(
  "docker",
  [
    "exec",
    "-i",
    "supabase_db_spendguard",
    "psql",
    "-XqAt",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
  ],
  {
    input: `
do $$
declare s record;
begin
  if not exists (select from pg_namespace where nspname = 'vault') then return; end if;
  for s in select * from (values
      ('mail_provider', 'mailpit'),
      ('mail_endpoint', 'http://supabase_inbucket_spendguard:8025/api/v1/send'),
      ('mail_from', 'noreply@example.test'),
      ('security_alert_to', 'ops@example.test'),
      ('step_up_key', '${localStepUpKey}')) v(name, value) loop
    if exists (select from vault.secrets where name = s.name) then
      perform vault.update_secret((select id from vault.secrets where name = s.name), s.value);
    else
      perform vault.create_secret(s.value, s.name);
    end if;
  end loop;
end $$;`,
    stdio: ["pipe", "ignore", "inherit"],
  },
);

const server = spawn(
  "next",
  ["dev", "--hostname", "127.0.0.1", "--port", "3000"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: local.API_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.PUBLISHABLE_KEY,
      STEP_UP_SECRET: localStepUpKey,
    },
  },
);
server.on("exit", (code) => process.exit(code ?? 1));
