import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const psql = [
  "exec",
  "-i",
  "supabase_db_spendguard",
  "psql",
  "-X",
  "-v",
  "ON_ERROR_STOP=1",
  "-U",
  "postgres",
  "-d",
  "postgres",
];

// Use only this checkout's local services. Do not print CLI status or keys.
const status = JSON.parse(
  execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" }),
);
assert.equal(new URL(status.API_URL).hostname, "127.0.0.1");
assert.equal(new URL(status.MAILPIT_URL).hostname, "127.0.0.1");
const mail = await fetch(new URL("/livez", status.MAILPIT_URL));
assert.equal(mail.status, 200, "Local email service is unavailable");
const key = status.PUBLISHABLE_KEY ?? status.ANON_KEY;
const health = await fetch(new URL("/auth/v1/health", status.API_URL), {
  headers: { apikey: key },
});
assert.equal(health.status, 200, "Auth is unavailable");
const client = createClient(status.API_URL, key, {
  auth: { persistSession: false },
});
const { error } = await client.from("expenses").select("id").limit(1);
assert.equal(
  error?.code,
  "42501",
  "Expected anonymous expense reads to be denied",
);

// Every worktree shares one database volume, and `supabase start` reuses it
// without applying newer migrations. Fail before features break with a 503.
const files = readdirSync(new URL("../supabase/migrations/", import.meta.url))
  .filter((name) => /^\d+_.+\.sql$/.test(name))
  .sort();
const applied = new Set(
  execFileSync(
    "docker",
    [
      ...psql,
      "-tAc",
      "select version from supabase_migrations.schema_migrations",
    ],
    { encoding: "utf8" },
  )
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean),
);
const pending = files.filter((name) => !applied.has(name.split("_", 1)[0]));
assert.equal(
  pending.length,
  0,
  `Local database is missing ${pending.length} migration(s):\n  ${pending.join(
    "\n  ",
  )}\nReview the SQL, then run \`npx supabase migration up\`.`,
);
const known = new Set(files.map((name) => name.split("_", 1)[0]));
const extra = [...applied].filter((version) => !known.has(version));
if (extra.length)
  console.log(
    `Note: database has ${extra.length} migration(s) not in this checkout ` +
      `(${extra.join(", ")}), likely applied from another worktree.`,
  );

// Emulate two verified subjects inside a transaction, never create a login.
execFileSync("docker", psql, {
  input: `
  begin;
  select gen_random_uuid() as actor, gen_random_uuid() as stranger, gen_random_uuid() as home \\gset
  insert into auth.users(id,email_confirmed_at) values (:'actor', now()), (:'stranger', now());
  -- Household access requires a live Auth session (003 session guard).
  insert into auth.sessions(id,user_id) values (:'actor', :'actor'), (:'stranger', :'stranger');
  set local role authenticated;
  select set_config('request.jwt.claim.sub', :'actor', true);
  select set_config('request.jwt.claims', json_build_object('sub', :'actor', 'session_id', :'actor')::text, true);
  insert into public.households(id,name) values (:'home','Smoke test');
  insert into public.expenses(household_id,spent_on,payee,category,amount_cents)
     values (:'home', current_date,'Market','Groceries',2505);
  do $$
  begin
    if (select count(*) from public.expenses where amount_cents = 2505) <> 1
      then raise exception 'Owner read failed';
    end if;
  end $$;
  select set_config('request.jwt.claim.sub', :'stranger', true);
  select set_config('request.jwt.claims', json_build_object('sub', :'stranger', 'session_id', :'stranger')::text, true);
  do $$
  begin
    if exists (select from public.expenses) then raise exception 'Household data leaked';
    end if;
  end $$;
  rollback;
  `,
});
// 003 outbox delivery needs pg_cron, pg_net and Supabase Vault, and must
// reach Mailpit from inside the database container. Report, never print keys.
const extensions = execFileSync(
  "docker",
  [
    ...psql,
    "-At",
    "-c",
    "select string_agg(name || '=' || coalesce(installed_version, 'available'), ' ' order by name) from pg_available_extensions where name in ('pg_cron','pg_net','supabase_vault')",
  ],
  { encoding: "utf8" },
).trim();
const mailpitFromDb = execFileSync(
  "docker",
  [
    "exec",
    "supabase_db_spendguard",
    "curl",
    "-s",
    "-o",
    "/dev/null",
    "-w",
    "%{http_code}",
    "http://supabase_inbucket_spendguard:8025/livez",
  ],
  { encoding: "utf8" },
).trim();
console.log(
  `Outbox prerequisites: ${extensions}; Mailpit from database: ${mailpitFromDb === "200" ? "reachable" : "unreachable"}`,
);
console.log(
  "Auth and test mail healthy, anonymous API denied, owner write/read and stranger isolation passed. Test rows rolled back.",
);
