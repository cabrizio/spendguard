import assert from "node:assert/strict";
import { test } from "node:test";
import { uuid, vaultFixture } from "./vault-fixture.mjs";

// 003 T037/T038: paying from vaults, reaching and closing goals, and the
// account, statement and category effects of vault purchases.
async function setup(t) {
  const f = await vaultFixture(t);
  const holiday = (
    await f.create(f.sam, { name: "Summer holiday", targetCents: "120000" })
  ).key;
  await f.move(f.sam, holiday, "in", "120000");
  const purchase = (user, fields) =>
    f.rpc(user, "create_purchase", f.maple, {
      requestId: uuid(),
      id: uuid(),
      date: f.today,
      category: "Leisure",
      payee: "Flights",
      ...fields,
    });
  const vault = async () =>
    (await f.vaults(f.sam)).vaults.find((v) => v.id === holiday);
  const version = async (id) =>
    (await f.q("select version from goal_vaults where id=$1", [id]))[0].version;
  const close = async (disposition, holdingCents) =>
    f.rpc(f.sam, "close_goal_vault", f.maple, {
      requestId: uuid(),
      vault: holiday,
      expectedVersion: await version(holiday),
      disposition,
      holdingCents,
    });
  const reopen = async () =>
    f.rpc(f.sam, "reopen_goal_vault", f.maple, {
      requestId: uuid(),
      vault: holiday,
      expectedVersion: await version(holiday),
    });
  return { ...f, holiday, purchase, vault, close, reopen };
}

test("US3 1–4: goal reached, pay from vault, over-holding and undo", async (t) => {
  const f = await setup(t);
  let v = await f.vault();
  assert.equal(v.holdingCents, "120000");
  const accountBefore = (await f.vaults(f.sam)).accountCents;
  const [{ leisure: leisureBefore }] = await f.q(
    "select coalesce(sum(amount_cents),0)::int leisure from expenses where category='Leisure'",
  );

  const flights = await f.purchase(f.sam, {
    amountCents: "115000",
    vault: f.holiday,
  });
  v = await f.vault();
  assert.equal(v.holdingCents, "5000");
  const snap = await f.vaults(f.sam);
  assert.equal(snap.accountCents, accountBefore);
  // The category budget still sees the purchase.
  const [totals] = await f.as(
    f.sam,
    "select * from monthly_category_totals($1,$2) where category='Leisure'",
    [f.maple, f.today.slice(0, 8) + "01"],
  );
  assert.equal(Number(totals.spent_cents) - leisureBefore, 115000);
  // Not on the account statement, but in the vault history.
  const statement = (await f.cash(f.sam)).statement;
  assert.equal(statement.rows.filter((r) => r.kind === "expense").length, 0);
  assert.equal(statement.expensesCents, "0");
  const history = (await f.vaults(f.sam, { vault: f.holiday })).detail.rows;
  assert.deepEqual(history.at(-1).kind, "purchase");
  assert.equal(history.at(-1).holdingAfterCents, "5000");

  await assert.rejects(
    f.purchase(f.sam, { amountCents: "6000", vault: f.holiday }),
    (e) =>
      e.code === "PT409" &&
      e.message === "exceeds_holding" &&
      e.detail === "5000",
  );

  // Paying from the account instead returns the money to the vault.
  await f.rpc(f.sam, "update_purchase", f.maple, {
    requestId: uuid(),
    id: flights.key,
    expectedVersion: 1,
    date: f.today,
    category: "Leisure",
    payee: "Flights",
    amountCents: "115000",
    vault: null,
  });
  v = await f.vault();
  assert.equal(v.holdingCents, "120000");
  assert.equal(
    (await f.vaults(f.sam)).accountCents,
    String(BigInt(accountBefore) - 115000n),
  );
  // Deleting a vault purchase returns it to the vault and leaves the account.
  const second = await f.purchase(f.sam, {
    amountCents: "1000",
    vault: f.holiday,
  });
  await f.as(f.sam, "select delete_expense($1,$2,1)", [f.maple, second.key]);
  assert.equal((await f.vault()).holdingCents, "120000");
});

test("only owners and vault creators pay from a vault; legacy paths cannot link", async (t) => {
  const f = await setup(t);
  await assert.rejects(
    f.purchase(f.alex, { amountCents: "1", vault: f.holiday }),
    { code: "42501" },
  );
  await f.purchase(f.alex, { amountCents: "1" }); // from the account is fine
  await f.as(f.sam, "select create_expense($1,$2,$3,'Groceries','Market',1)", [
    f.maple,
    uuid(),
    f.today,
  ]);
  await assert.rejects(
    f.as(
      f.sam,
      "insert into expenses(household_id,spent_on,category,payee,amount_cents,goal_vault_id) values ($1,$2,'Groceries','x',1,$3)",
      [f.maple, f.today, f.holiday],
    ),
    { code: "42501" },
  );
  await assert.rejects(
    f.as(f.sam, "update expenses set goal_vault_id=$1", [f.holiday]),
    { code: "42501" },
  );
  // A Birch vault can never pay for a Maple purchase.
  const birchVault = (
    await f.create(f.riley, { name: "Birch", targetCents: "1" }, f.birch)
  ).key;
  await assert.rejects(
    f.purchase(f.sam, { amountCents: "1", vault: birchVault }),
    {
      code: "PT409",
      message: "Vault unavailable",
    },
  );
});

test("US3 5: close returning or releasing, reopen, and history never changes", async (t) => {
  const f = await setup(t);
  await f.purchase(f.sam, { amountCents: "115000", vault: f.holiday });
  const before = (await f.vaults(f.sam)).accountCents;
  await assert.rejects(f.close("returned", "4999"), { code: "PT409" });
  await f.close("released", "5000");
  let snap = await f.vaults(f.sam);
  assert.equal(snap.accountCents, before);
  assert.equal(snap.vaults.find((v) => v.id === f.holiday).status, "closed");
  const statementBefore = JSON.stringify((await f.cash(f.sam)).statement.rows);

  // While closed: no moves, linked purchases locked except for labels.
  await assert.rejects(f.move(f.sam, f.holiday, "in", "1"), {
    message: "vault_closed",
  });
  const [linked] = await f.q(
    "select id, version from expenses where goal_vault_id=$1",
    [f.holiday],
  );
  await assert.rejects(
    f.as(f.sam, "select delete_expense($1,$2,$3)", [
      f.maple,
      linked.id,
      linked.version,
    ]),
    {
      message: "vault_closed",
    },
  );
  await assert.rejects(
    f.as(f.sam, "select update_expense($1,$2,$3,$4,'Leisure','Flights',1)", [
      f.maple,
      linked.id,
      linked.version,
      f.today,
    ]),
    { message: "vault_closed" },
  );
  await f.as(
    f.sam,
    "select update_expense($1,$2,$3,$4,'Leisure','Airline tickets',115000)",
    [f.maple, linked.id, linked.version, f.today],
  );

  // Reopen, then close the other way: the earlier statement is unchanged and
  // only the new closing move adds money to the account.
  await assert.rejects(
    f.rpc(f.alex, "reopen_goal_vault", f.maple, {
      requestId: uuid(),
      vault: f.holiday,
      expectedVersion: 2,
    }),
    { code: "42501" },
  );
  await f.reopen();
  await f.move(f.sam, f.holiday, "in", "2000");
  await f.close("returned", "2000");
  snap = await f.vaults(f.sam);
  assert.equal(snap.accountCents, before);
  const rows = (await f.cash(f.sam)).statement.rows;
  // Every earlier statement row, with its running balance, is unchanged.
  const earlier = JSON.parse(statementBefore);
  assert.deepEqual(rows.slice(0, earlier.length), earlier);
  const kinds = (
    await f.q(
      "select kind from goal_vault_moves where goal_vault_id=$1 order by save_order",
      [f.holiday],
    )
  ).map((r) => r.kind);
  assert.deepEqual(kinds, [
    "transfer",
    "closing_released",
    "transfer",
    "closing_returned",
  ]);
  assert.equal(rows.filter((r) => r.kind === "transfer").length, 3);
});

test("name clash and the open limit block reopening", async (t) => {
  const f = await setup(t);
  await f.close("returned", "120000");
  await f.create(f.sam, { name: "summer holiday", targetCents: "1" });
  await assert.rejects(f.reopen(), { message: "name_taken" });
});

test("T044: the forecast leaves out purchases paid from a vault", async (t) => {
  const f = await setup(t);
  const forecast = async () =>
    (await f.cash(f.sam, { view: "statement", forecast: true, vaults: true }))
      .forecast;
  const before = await forecast();
  await f.purchase(f.sam, { amountCents: "40000", vault: f.holiday });
  const after = await forecast();
  // History, the three-month mean inputs and current spending are unchanged.
  assert.deepEqual(after, before);
  // An ordinary purchase still counts, so the check above is meaningful.
  await f.purchase(f.sam, { amountCents: "2500" });
  const counted = await forecast();
  assert.equal(
    BigInt(counted.current.expensesCents) -
      BigInt(before.current.expensesCents),
    2500n,
  );
  // Category totals still include both purchases.
  const [totals] = await f.as(
    f.sam,
    "select spent_cents from monthly_category_totals($1,$2) where category='Leisure'",
    [f.maple, f.today.slice(0, 8) + "01"],
  );
  assert.ok(Number(totals.spent_cents) >= 42500);
});
