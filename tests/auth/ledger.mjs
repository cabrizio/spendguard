import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";

const local = JSON.parse(
  execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8" }),
);
assert.equal(local.API_URL, "http://127.0.0.1:54321");
assert.ok(local.PUBLISHABLE_KEY?.startsWith("sb_publishable_"));
const client = createClient(local.API_URL, local.PUBLISHABLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    flowType: "pkce",
  },
});
function checked({ data, error }) {
  if (error) throw new Error(`Local Supabase request failed (${error.code})`);
  return data;
}

async function signIn() {
  const email = `ledger-${crypto.randomUUID()}@example.test`;
  checked(
    await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: "http://127.0.0.1:3000/auth/callback" },
    }),
  );
  const mail = "http://127.0.0.1:54324/api/v1";
  for (let i = 0; i < 40; i++) {
    const inbox = await (
      await fetch(`${mail}/search?query=to:${email}`)
    ).json();
    const message = inbox.messages[0];
    if (!message) {
      await delay(250);
      continue;
    }
    const { HTML } = await (
      await fetch(`${mail}/message/${message.ID}`)
    ).json();
    const link = new URL(
      HTML.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"),
    );
    assert.equal(link.origin, local.API_URL);
    const verification = await fetch(link, { redirect: "manual" });
    const code = new URL(verification.headers.get("location")).searchParams.get(
      "code",
    );
    assert.ok(code);
    checked(await client.auth.exchangeCodeForSession(code));
    return;
  }
  throw new Error("Local sign-in email did not arrive");
}

await signIn();
try {
  const { id: target } = checked(
    await client
      .from("households")
      .insert({ name: "Ledger test", time_zone: "UTC" })
      .select("id")
      .single(),
  );
  const key = { target, expense_id: crypto.randomUUID() };
  const purchase = {
    ...key,
    purchase_date: "2024-02-29",
    expense_category: "Groceries",
    merchant: "Market",
    cents: 2505,
  };
  const submit = () => client.rpc("create_expense", purchase).single();
  const [first, second] = (await Promise.all([submit(), submit()])).map(
    checked,
  );
  assert.equal(first.version, 1);
  assert.equal(first.id, second.id);
  const edit = (cents) =>
    client
      .rpc("update_expense", { ...purchase, cents, expected_version: 1 })
      .single();
  const results = await Promise.all([edit(2600), edit(2700)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.error).error.code, "PT409");
  const winner = checked(results.find((r) => !r.error));
  assert.equal(winner.version, 2);
  const remove = (expected_version) =>
    client.rpc("delete_expense", { ...key, expected_version });
  assert.equal((await remove(1)).status, 409);
  const totals = async () =>
    checked(
      await client
        .rpc("monthly_totals", { target, period_start: "2024-02-01" })
        .single(),
    );
  assert.equal((await totals()).remaining_cents, String(-winner.amount_cents));
  checked(await remove(2));
  assert.equal((await totals()).spent_cents, "0");
  console.log(
    "Concurrent creates, conflicting edits, stale deletion and monthly balances passed.",
  );
} finally {
  checked(await client.auth.signOut({ scope: "local" }));
}
