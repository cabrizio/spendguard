import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { checked, localClient, signIn } from "./local-client.mjs";

// Exercise the live Data API as ordinary users, without a service key or SQL fixtures.
const owner = localClient(),
  guest = localClient(),
  anonymous = localClient();
const recipient = `member-${randomUUID()}@example.test`;
const period_start = "2024-04-01";

async function seed(client, name, cents) {
  const { id: target } = checked(
    await client.from("households").insert({ name }).select("id").single(),
  );
  const limit = {
    household_id: target,
    category: "Groceries",
    month: period_start,
    limit_cents: 60000,
  };
  checked(await client.from("budgets").insert(limit));
  const purchase = {
    target,
    expense_id: randomUUID(),
    purchase_date: "2024-04-30",
    expense_category: "Groceries",
    merchant: "Market",
    cents,
  };
  checked(await client.rpc("create_expense", purchase));
  return { target, limit, purchase };
}

async function cannotChange(client, purchase) {
  const edit = { ...purchase, cents: 1, expected_version: 1 };
  const { target, expense_id } = purchase;
  assert.equal((await client.rpc("update_expense", edit)).status, 409);
  assert.equal(
    (
      await client.rpc("delete_expense", {
        target,
        expense_id,
        expected_version: 1,
      })
    ).status,
    409,
  );
}

async function cannotManage(client, { target, limit }) {
  assert.equal(
    (await client.from("budgets").insert({ ...limit, category: "Transport" }))
      .error?.code,
    "42501",
  );
  for (const write of [
    client.from("budgets").update({ limit_cents: 1 }),
    client.from("budgets").delete(),
  ]) {
    assert.equal(
      checked(await write.eq("household_id", target).select("category")).length,
      0,
    );
  }
  assert.equal(
    (await client.rpc("household_access", { target })).error?.code,
    "42501",
  );
}

async function isolated(client, home) {
  const { target, purchase } = home;
  for (const table of [
    "households",
    "household_members",
    "budgets",
    "expenses",
  ]) {
    const column = table === "households" ? "id" : "household_id";
    assert.equal(
      checked(await client.from(table).select("*").eq(column, target)).length,
      0,
    );
  }
  for (const rpc of ["monthly_totals", "monthly_category_totals"]) {
    assert.equal(
      checked(await client.rpc(rpc, { target, period_start })).length,
      0,
    );
  }
  assert.equal(
    checked(await client.rpc("household_month", { target })).length,
    0,
  );
  assert.equal(
    (
      await client.rpc("create_expense", {
        ...purchase,
        expense_id: randomUUID(),
      })
    ).error?.code,
    "42501",
  );
  await cannotChange(client, purchase);
  await cannotManage(client, home);
}

async function totals(client, target, spent) {
  const result = checked(
    await client.rpc("monthly_totals", { target, period_start }).single(),
  );
  assert.equal(result.spent_cents, String(spent));
  assert.equal(result.planned_cents, "60000");
}

try {
  await signIn(owner, `owner-${randomUUID()}@example.test`);
  await signIn(guest, recipient);
  const a = await seed(owner, "Maple", 2505);
  const b = await seed(guest, "Cedar", 1300);
  const { target } = a;
  assert.equal(
    (await anonymous.from("expenses").select("id")).error?.code,
    "42501",
  );
  assert.equal(
    (await anonymous.rpc("monthly_totals", { target, period_start })).error
      ?.code,
    "42501",
  );
  await isolated(owner, b);
  await isolated(guest, a);
  const member_id = checked(await guest.auth.getUser()).user.id;
  assert.equal(
    (
      await guest
        .from("household_members")
        .insert({ household_id: target, user_id: member_id })
    ).error?.code,
    "42501",
  );
  const token = randomBytes(32).toString("hex");
  checked(
    await owner.rpc("issue_invitation", {
      target,
      recipient,
      token_digest: createHash("sha256").update(token).digest("hex"),
    }),
  );
  checked(await guest.rpc("redeem_invitation", { token }));
  await cannotManage(guest, a);
  await cannotChange(guest, a.purchase);
  const mine = { ...a.purchase, expense_id: randomUUID(), cents: 100 };
  checked(await guest.rpc("create_expense", mine));
  await totals(guest, target, 2605);
  await totals(guest, b.target, 1300);
  checked(await owner.rpc("remove_member", { target, member_id }));
  await isolated(guest, a);
  await cannotChange(guest, mine);
  await totals(owner, target, 2605);
  await totals(guest, b.target, 1300);
  assert.equal(checked(await guest.from("expenses").select("id")).length, 1);
  console.log(
    "Live two-household isolation, member permissions and post-removal access passed.",
  );
} finally {
  await Promise.all(
    [owner, guest].map((client) => client.auth.signOut({ scope: "local" })),
  );
}
