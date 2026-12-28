import { test } from "node:test";
import assert from "node:assert/strict";
import { testDatabase } from "./database.mjs";

test("family budget policies", async (t) => {
  const db = await testDatabase(t);
  const [owner, member, stranger, home] = Array.from({ length: 4 }, () =>
    crypto.randomUUID(),
  );
  await db.query("insert into auth.users values ($1), ($2), ($3)", [
    owner,
    member,
    stranger,
  ]);
  async function signIn(id) {
    await db.exec("set role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [
      id,
    ]);
  }
  const expenses = () => db.query("select * from expenses").then((r) => r.rows);
  const spend = (amount) =>
    db.query(
      "insert into expenses(household_id,spent_on,category,payee,amount_cents) values ($1,'2024-02-29','Groceries','Market',$2)",
      [home, amount],
    );
  await signIn(owner);
  await db.query("insert into households(id,name) values ($1,'Maple')", [home]);
  await db.query(
    "insert into budgets values ($1,'2024-02-01','Groceries',60000)",
    [home],
  );
  await spend(2505);
  await db.exec("reset role");
  await db.query("insert into household_members values ($1,$2)", [
    home,
    member,
  ]);

  await t.test(
    "member reads shared rows and edits only their own purchases",
    async () => {
      await signIn(member);
      assert.equal((await expenses())[0].amount_cents, 2505);
      assert.equal((await db.query("select * from budgets")).rows.length, 1);
      assert.equal((await db.query("delete from budgets")).affectedRows, 0);
      await spend(100);
      const mine = (await expenses()).find((row) => row.created_by === member);
      const theirs = (await expenses()).find((row) => row.created_by === owner);
      const edit = (id) =>
        db.query(
          "select version from update_expense($1,$2,1,'2024-02-29','Groceries','Market',500)",
          [home, id],
        );
      await assert.rejects(edit(theirs.id), { code: "PT409" });
      await assert.rejects(
        db.query("select delete_expense($1,$2,1)", [home, theirs.id]),
        { code: "PT409" },
      );
      assert.equal((await edit(mine.id)).rows[0].version, 2);
      await assert.rejects(
        db.query("update expenses set created_by=$1", [owner]),
        /permission denied/,
      );
      await db.query("select delete_expense($1,$2,2)", [home, mine.id]);
      assert.equal((await expenses())[0].amount_cents, 2505);
    },
  );
  await t.test("stranger cannot read, join, write or delete", async () => {
    await signIn(stranger);
    for (const table of [
      "households",
      "household_members",
      "expenses",
      "budgets",
    ]) {
      assert.deepEqual((await db.query("select * from " + table)).rows, []);
    }
    await assert.rejects(
      db.query("insert into household_members values ($1,$2)", [
        home,
        stranger,
      ]),
      /permission denied/,
    );
    await assert.rejects(spend(100), /row-level security/);
    await assert.rejects(db.query("delete from expenses"), { code: "42501" });
  });
  await t.test("limits are scoped by month, household and owner", async () => {
    await signIn(owner);
    const {
      rows: [other],
    } = await db.query(
      "insert into households(name) values ('Birch') returning id",
    );
    const save = (id, month, category, cents) =>
      db.query(
        `insert into budgets (household_id,month,category,limit_cents) values ($1,$2,$3,$4)
       on conflict (household_id,month,category) do update set limit_cents=excluded.limit_cents`,
        [id, month, category, cents],
      );
    const total = async (id, month) =>
      (
        await db.query(
          "select sum(limit_cents)::int as cents from budgets where household_id=$1 and month=$2",
          [id, month],
        )
      ).rows[0].cents;
    const april = "2026-04-01";
    await save(home, "2026-03-01", "Transport", 1234);
    await save(other.id, april, "Groceries", 0);
    await save(home, april, "Groceries", 60000);
    await save(home, april, "Transport", 10000);
    assert.equal(await total(home, april), 70000);
    await save(home, april, "Transport", 12000);
    assert.equal(await total(home, april), 72000);
    assert.equal(await total(home, "2026-03-01"), 1234);
    assert.equal(await total(other.id, april), 0);
    for (const invalid of [-1, 1000000000]) {
      await assert.rejects(save(home, april, "Transport", invalid), {
        code: "23514",
      });
    }
    await signIn(member);
    assert.equal(await total(home, april), 72000);
    assert.equal(await total(other.id, april), null);
    await assert.rejects(save(home, april, "Transport", 50), { code: "42501" });
    await assert.rejects(save(home, april, "Other", 50), { code: "42501" });
    assert.equal(
      (await db.query("update budgets set limit_cents=1")).affectedRows,
      0,
    );
    assert.equal(await total(home, april), 72000);
    await signIn(stranger);
    await assert.rejects(save(home, april, "Other", 50), { code: "42501" });
  });
  await t.test("revocation takes effect on the next query", async () => {
    await db.exec("reset role; delete from household_members");
    await signIn(member);
    assert.deepEqual(await expenses(), []);
    await assert.rejects(spend(100), /row-level security/);
  });
  await t.test(
    "owner can correct purchases, invalid amount and month rejected",
    async () => {
      await signIn(owner);
      await assert.rejects(spend(0), /check constraint/);
      await assert.rejects(
        db.query("update budgets set month='2024-02-02'"),
        /check constraint/,
      );
      const [original] = await expenses();
      await db.query(
        "select update_expense($1,$2,1,'2024-02-29','Groceries','Market',125)",
        [home, original.id],
      );
    },
  );
  await t.test(
    "household validation and ownership apply to direct writes",
    async () => {
      await signIn(owner);
      for (const [name, zone] of [
        ["Maple", "Mars/Olympus"],
        ["Tree", "+03:00"],
        ["   ", "UTC"],
        ["\t", "UTC"],
        ["x".repeat(81), "UTC"],
      ]) {
        await assert.rejects(
          db.query("insert into households(name,time_zone) values ($1,$2)", [
            name,
            zone,
          ]),
          { code: "23514" },
        );
      }
      await assert.rejects(
        db.query("insert into households(name, owner_id) values ('Other',$1)", [
          stranger,
        ]),
        /row-level security/,
      );
    },
  );
  const summary = async (id) =>
    (await db.query("select * from household_month($1)", [id])).rows;
  await t.test(
    "two households have independent local months and totals",
    async () => {
      await signIn(owner);
      const {
        rows: [second],
      } = await db.query(
        "insert into households(name,time_zone) values ('  Cedar  ','Pacific/Kiritimati') returning *",
      );
      assert.equal(second.name, "Cedar");
      assert.equal(second.owner_id, owner);
      const [{ month_start }] = await summary(second.id);
      const [{ expected }] = (
        await db.query(
          "select to_char(now() at time zone 'Pacific/Kiritimati','YYYY-MM-01') as expected",
        )
      ).rows;
      assert.equal(month_start, expected);
      assert.deepEqual(await summary(second.id), [
        {
          month_start,
          spent_cents: "0",
          planned_cents: "0",
          has_limits: false,
        },
      ]);
      await db.query("insert into budgets values ($1,$2,'Transport',70000)", [
        second.id,
        month_start,
      ]);
      await db.query(
        `insert into expenses(household_id,spent_on,payee,category,amount_cents)
      select $1, d, 'Market', 'Groceries', 2505 from unnest(array[
        $2::date - 1, $2::date
      ]) as dates(d)`,
        [second.id, month_start],
      );
      assert.deepEqual(await summary(second.id), [
        {
          month_start,
          spent_cents: "2505",
          planned_cents: "70000",
          has_limits: true,
        },
      ]);
      const [maple] = await summary(home);
      // The separate fixture's only expense is 125 cents in February 2024.
      assert.equal(
        maple.spent_cents,
        maple.month_start === "2024-02-01" ? "125" : "0",
      );
      await signIn(member);
      assert.deepEqual(await summary(second.id), []);
      await db.exec("reset role");
      await db.query("insert into household_members values ($1,$2)", [
        second.id,
        member,
      ]);
      await signIn(member);
      assert.deepEqual((await db.query("select name from households")).rows, [
        { name: "Cedar" },
      ]);
      assert.equal((await summary(second.id))[0].spent_cents, "2505");
      await db.exec("reset role; delete from household_members");
      await signIn(member);
      assert.deepEqual(await summary(second.id), []);
    },
  );
  await t.test("anonymous access denied", async () => {
    await db.exec("set role anon");
    await assert.rejects(expenses(), /permission denied/);
    await assert.rejects(summary(home), /permission denied/);
  });
});
