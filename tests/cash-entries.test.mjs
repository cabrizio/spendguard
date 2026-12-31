import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { test } from "node:test";
import { seedUser, testDatabase, grantStepUp } from "./database.mjs";

const denied = { code: "42501" };
const invalid = { code: "23514" };

async function fixture(t) {
  const db = await testDatabase(t);
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  const owner = await seedUser(db);
  const member = await seedUser(db);
  const unverified = await seedUser(db, { verified: false });
  const stranger = await seedUser(db);
  // 003: removing members and revoking invitations need a step-up grant.
  await grantStepUp(db, owner);
  const home = uuid();
  const other = uuid();
  await rows(
    `insert into households(id, name, owner_id, time_zone) values
    ($1,'Maple',$3,'Pacific/Kiritimati'), ($2,'Cedar',$3,'Pacific/Pago_Pago')`,
    [home, other, owner],
  );
  await rows("insert into household_members values ($1,$2),($1,$3)", [
    home,
    member,
    unverified,
  ]);

  // Simulate the restricted role of a write RPC, without changing its caller.
  async function login(id, role = "spendguard_cash_writer") {
    await db.exec("set role " + role);
    await rows("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  const state = async () =>
    (
      await rows(
        "select last_order::int,revision::int from cash_state where household_id=$1",
        [home],
      )
    )[0];
  const opening = (amount, day = "2024-02-29", target = home) =>
    rows(
      "insert into account_openings(household_id,effective_on,amount_cents) values ($1,$2,$3) returning *",
      [target, day, amount],
    );
  const income = ({
    amount = 100,
    kind = "salary",
    description = null,
    day = "2024-02-29",
    target = home,
  } = {}) =>
    rows(
      `insert into income_payments(id,household_id,received_on,kind,amount_cents,description)
     values ($1,$2,$3,$4,$5,$6) returning *`,
      [uuid(), target, day, kind, amount, description],
    );
  return {
    db,
    rows,
    login,
    state,
    opening,
    income,
    home,
    other,
    owner,
    member,
    unverified,
    stranger,
  };
}

test("openings and income share household access but have distinct write permissions", async (t) => {
  const {
    db,
    rows,
    login,
    state,
    opening,
    income,
    home,
    other,
    owner,
    member,
    unverified,
    stranger,
  } = await fixture(t);
  await login(stranger, "anon");
  await assert.rejects(rows("select * from account_openings"), denied);
  await assert.rejects(rows("select * from income_payments"), denied);
  await login(member);
  await assert.rejects(opening(0), denied);
  await assert.rejects(income({ target: other }), denied);
  await login(owner);
  await assert.rejects(rows("update account_openings set version=1"), denied);
  await assert.rejects(
    rows("update account_openings set household_id=household_id"),
    denied,
  );
  await assert.rejects(rows("delete from account_openings"), denied);
  assert.deepEqual(await rows("select * from account_openings"), []);
  const [start] = await opening(0);
  assert.equal(start.version, 1);
  assert.equal(start.amount_cents, 0);
  await assert.rejects(opening(1), { code: "23505" });
  await opening(-50, "2024-03-01", other);
  const [salary] = await income({ description: "  Payroll\t" });
  assert.equal(salary.description, "Payroll");
  assert.equal(salary.created_by, owner);
  assert.equal(salary.version, 1);
  assert.equal(Number(salary.save_order), 1);
  await income({ target: other });

  await login(member, "authenticated");
  assert.deepEqual(await rows("select * from account_openings"), [start]);
  assert.deepEqual(await rows("select * from income_payments"), [salary]);
  await rows(
    `insert into expenses(household_id,spent_on,payee,category,amount_cents)
     values ($1,'2024-02-29','Market','Groceries',50)`,
    [home],
  );
  for (const actor of [owner, member]) {
    await login(actor, "authenticated");
    await assert.rejects(opening(1), denied);
    await assert.rejects(income(), denied);
    for (const table of ["account_openings", "income_payments"]) {
      await assert.rejects(
        rows("update " + table + " set amount_cents=1"),
        denied,
      );
      await assert.rejects(rows("delete from " + table), denied);
    }
  }

  await login(member);
  const [extra] = await income({ kind: "extra", description: " \t\n " });
  assert.equal(extra.description, null);
  assert.equal(extra.created_by, member);
  assert.equal(Number(extra.save_order), 3);
  assert.deepEqual(await state(), { last_order: 3, revision: 4 });
  assert.deepEqual(
    await rows("update account_openings set amount_cents=-5 returning *"),
    [],
  );
  assert.deepEqual(
    await rows(
      "update income_payments set amount_cents=1 where id=$1 returning *",
      [salary.id],
    ),
    [],
  );
  assert.deepEqual(
    await rows("delete from income_payments where id=$1 returning *", [
      salary.id,
    ]),
    [],
  );
  for (const column of [
    "id",
    "household_id",
    "version",
    "created_by",
    "created_at",
    "save_order",
  ]) {
    await assert.rejects(
      rows(`update income_payments set ${column}=${column}`),
      denied,
    );
    if (!["id", "household_id"].includes(column))
      await assert.rejects(
        rows(`insert into income_payments(${column}) values(default)`),
        denied,
      );
  }
  const [edited] = await rows(
    "update income_payments set description='  Work ' where id=$1 returning *",
    [extra.id],
  );
  assert.deepEqual(edited, { ...extra, description: "Work", version: 2 });
  await login(owner);
  const [corrected] = await rows(
    "update income_payments set amount_cents=125 where id=$1 returning *",
    [extra.id],
  );
  assert.deepEqual(corrected, { ...edited, amount_cents: 125, version: 3 });
  const [updated] = await rows(
    "update account_openings set amount_cents=-999999999 where household_id=$1 returning *",
    [home],
  );
  assert.deepEqual(updated, { ...start, amount_cents: -999999999, version: 2 });
  assert.deepEqual(await state(), { last_order: 3, revision: 7 });
  const [budget] = await rows(
    "select * from monthly_totals($1, '2024-02-01')",
    [home],
  );
  assert.equal(budget.spent_cents, "50");
  assert.equal(budget.remaining_cents, "-50");

  // The creator retains control after an owner edit. Roll back so the same
  // payment can also verify attribution and access after membership removal.
  await login(member);
  await db.exec("begin");
  assert.deepEqual(
    await rows("delete from income_payments where id=$1 returning *", [
      extra.id,
    ]),
    [corrected],
  );
  assert.deepEqual(await state(), { last_order: 3, revision: 8 });
  await db.exec("rollback");
  await login(owner, "authenticated");
  await rows("select remove_member($1,$2)", [home, member]);
  for (const actor of [member, unverified, stranger]) {
    await login(actor);
    assert.deepEqual(await rows("select * from account_openings"), []);
    assert.deepEqual(await rows("select * from income_payments"), []);
    await assert.rejects(income(), denied);
    assert.deepEqual(
      await rows("delete from income_payments where id=$1 returning *", [
        extra.id,
      ]),
      [],
    );
  }
  await login(owner);
  assert.deepEqual(
    await rows("delete from income_payments where id=$1 returning *", [
      extra.id,
    ]),
    [corrected],
  );
  assert.deepEqual(await state(), { last_order: 3, revision: 8 });
  await db.exec("reset role");
  await rows("delete from households where id=$1", [home]);
  for (const table of ["income_payments", "account_openings"]) {
    assert.deepEqual(await rows("select household_id from " + table), [
      { household_id: other },
    ]);
  }
});

test("local dates, exact entry limits and failed transactions protect both counters", async (t) => {
  const { db, rows, login, state, opening, income, home, other, owner } =
    await fixture(t);
  await login(owner);
  const [{ east, west }] = await rows(`select
    (statement_timestamp() at time zone 'Pacific/Kiritimati')::date::text as east,
    (statement_timestamp() at time zone 'Pacific/Pago_Pago')::date::text as west`);
  assert.ok(east > west);
  for (const day of ["infinity", "-infinity", "9999-12-31"]) {
    await assert.rejects(income({ day }), invalid);
    await assert.rejects(opening(0, day), invalid);
  }
  await assert.rejects(income({ day: east, target: other }), invalid);
  await assert.rejects(opening(1, east, other), invalid);
  for (const amount of [-1000000000, 1000000000])
    await assert.rejects(opening(amount), invalid);
  for (const amount of [-1, 0, 1000000000])
    await assert.rejects(income({ amount }), invalid);
  await assert.rejects(income({ kind: "refund" }), invalid);
  await assert.rejects(income({ description: "x".repeat(81) }), invalid);
  assert.deepEqual(await state(), { last_order: 0, revision: 0 });
  await opening(999999999, east);
  const [payment] = await income({
    amount: 999999999,
    day: east,
    description: "  " + "é".repeat(80) + " ",
  });
  assert.equal(payment.description, "é".repeat(80));
  const before = await state();
  await assert.rejects(
    rows("update income_payments set received_on='infinity'"),
    invalid,
  );
  await assert.rejects(
    rows("update account_openings set effective_on='9999-12-31'"),
    invalid,
  );
  await db.exec("begin");
  await income();
  await rows(
    "update account_openings set amount_cents=0 where household_id=$1",
    [home],
  );
  await db.exec("rollback");
  assert.deepEqual(await state(), before);
  assert.deepEqual(await rows("select * from income_payments"), [payment]);

  // A missing counter on a live household must abort a deletion, unlike
  // a cascading household removal that has no surviving balance.
  await db.exec("begin; reset role");
  await rows("delete from cash_state where household_id=$1", [home]);
  await login(owner);
  await assert.rejects(
    rows("delete from income_payments where id=$1", [payment.id]),
    denied,
  );
  await db.exec("rollback");
  assert.deepEqual(await state(), before);
  assert.deepEqual(await rows("select * from income_payments"), [payment]);
});
