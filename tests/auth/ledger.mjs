import assert from "node:assert/strict";
import { localClient, checked, signIn } from "./local-client.mjs";

const client = localClient();
await signIn(client, `ledger-${crypto.randomUUID()}@example.test`);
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
