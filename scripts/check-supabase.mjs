import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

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

// Emulate two verified subjects inside a transaction, never create a login.
execFileSync(
  "docker",
  [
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
  ],
  {
    input: `
  begin;
  select gen_random_uuid() as actor, gen_random_uuid() as stranger, gen_random_uuid() as home \\gset
  insert into auth.users(id,email_confirmed_at) values (:'actor', now()), (:'stranger', now());
  set local role authenticated;
  select set_config('request.jwt.claim.sub', :'actor', true);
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
  do $$
  begin
    if exists (select from public.expenses) then raise exception 'Household data leaked';
    end if;
  end $$;
  rollback;
  `,
  },
);
console.log(
  "Auth and test mail healthy, anonymous API denied, owner write/read and stranger isolation passed. Test rows rolled back.",
);
