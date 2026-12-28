import { test } from "node:test";
import assert from "node:assert/strict";
import { testDatabase } from "./database.mjs";

test("expense ledger", async (t) => {
  const db = await testDatabase(t);
  const [owner, creator, outsider, home, other] = Array.from(
    { length: 5 },
    () => crypto.randomUUID(),
  );
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  async function login(user) {
    await db.exec("set role authenticated");
    await rows("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  await rows("insert into auth.users values ($1),($2),($3)", [
    owner,
    creator,
    outsider,
  ]);
  await rows(
    `insert into households(id,owner_id,name,time_zone)
    values ($1,$3,'Maple','Pacific/Kiritimati'), ($2,$3,'Cedar','Pacific/Pago_Pago')`,
    [home, other, owner],
  );
  await rows("insert into household_members values ($1,$2)", [home, creator]);

  const create = (id, day, cents = 2505, payee = " Market ", house = home) =>
    rows("select * from create_expense($1,$2,$3,'Groceries',$4,$5)", [
      house,
      id,
      day,
      payee,
      cents,
    ]);
  const edit = (id, version, day, cents = 2600) =>
    rows("select * from update_expense($1,$2,$3,$4,'Transport','Bus', $5)", [
      home,
      id,
      version,
      day,
      cents,
    ]);
  const remove = (id, version) =>
    rows("select delete_expense($1,$2,$3)", [home, id, version]);
  const month = (day, house = home) =>
    rows("select * from monthly_totals($1,$2)", [house, day]);
  const byCategory = (day) =>
    rows("select * from monthly_category_totals($1,$2)", [home, day]);

  await t.test("leap day, local today, invalid dates and payees", async () => {
    await login(owner);
    const id = crypto.randomUUID();
    await assert.rejects(create(id, "2023-02-29"), { code: "22008" });
    await assert.rejects(create(id, "2024-02-29", 1, " \t "), {
      code: "23514",
    });
    await assert.rejects(create(id, "infinity"), { code: "23514" });
    await assert.rejects(create(id, "-infinity"), { code: "23514" });
    await assert.rejects(
      rows(
        `insert into expenses(household_id,spent_on,payee,category,amount_cents,version)
        values ($1,'2024-02-29','Market','Groceries',2505,10)`,
        [home],
      ),
      { code: "42501" },
    );
    const [leap] = await create(id, "2024-02-29");
    await assert.rejects(create(id, "2024-02-29", 2505, "Market", other), {
      code: "PT409",
    });
    assert.equal(leap.payee, "Market");
    assert.equal((await month("2024-02-01"))[0].spent_cents, "2505");
    assert.equal((await month("2024-03-01"))[0].spent_cents, "0");
    await remove(id, 1);
    for (const house of [home, other]) {
      const [dates] = await rows(
        `select today::text, (today+1)::text as tomorrow from
        (select (now() at time zone time_zone)::date today from households where id=$1) d`,
        [house],
      );
      const expense = crypto.randomUUID();
      await assert.rejects(create(expense, dates.tomorrow, 1, "Shop", house), {
        code: "23514",
      });
      await create(expense, dates.today, 1, "Shop", house);
      if (house === home)
        await assert.rejects(edit(expense, 1, dates.tomorrow), {
          code: "23514",
        });
      await rows("select delete_expense($1,$2,1)", [house, expense]);
    }
  });

  await t.test(
    "retries, stale writes and moving a purchase across months",
    async () => {
      await login(owner);
      await rows(
        "insert into budgets values ($1,'2024-04-01','Groceries',60000), ($1,'2024-04-01','Transport',10000)",
        [home],
      );
      const id = crypto.randomUUID();
      await login(creator);
      const [first] = await create(id, "2024-04-30");
      assert.equal(first.version, 1);
      assert.deepEqual(await create(id, "2024-04-30", 2505, "Market"), [first]);
      await assert.rejects(create(id, "2024-04-30", 999), { code: "PT409" });
      assert.equal((await rows("select id from expenses")).length, 1);
      assert.deepEqual(await month("2024-04-01"), [
        {
          month_start: "2024-04-01",
          planned_cents: "70000",
          spent_cents: "2505",
          remaining_cents: "67495",
          has_limits: true,
        },
      ]);
      assert.equal((await byCategory("2024-04-01")).length, 5);
      await assert.rejects(rows("update expenses set amount_cents = 1"), {
        code: "42501",
      });
      await assert.rejects(rows("delete from expenses"), { code: "42501" });
      await login(owner);
      await assert.rejects(create(id, "2024-04-30"), { code: "PT409" });
      const [moved] = await edit(id, 1, "2024-05-01");
      assert.equal(moved.version, 2);
      assert.equal(moved.created_by, creator);
      await login(creator);
      await assert.rejects(create(id, "2024-04-30"), { code: "PT409" });
      await assert.rejects(edit(id, 1, "2024-04-30"), { code: "PT409" });
      await assert.rejects(remove(id, 1), { code: "PT409" });
      assert.equal((await month("2024-04-01"))[0].remaining_cents, "70000");
      assert.equal((await month("2024-05-01"))[0].remaining_cents, "-2600");
      const transport = (await byCategory("2024-05-01")).find(
        (r) => r.category === "Transport",
      );
      assert.equal(transport.remaining_cents, "-2600");
      assert.equal(transport.has_limit, false);
      await remove(id, 2);
      assert.equal((await month("2024-05-01"))[0].spent_cents, "0");
    },
  );

  await t.test("year boundaries, pagination and access loss", async () => {
    await login(creator);
    const id = crypto.randomUUID();
    await create(id, "2024-12-31", 1);
    await rows(
      `insert into expenses(household_id,spent_on,payee,category,amount_cents)
     select $1,'2025-01-01','Shop','Other',999999999 from generate_series(1,1001)`,
      [home],
    );
    assert.equal((await month("2025-01-01"))[0].spent_cents, "1000999998999");
    assert.equal((await month("2024-12-01"))[0].spent_cents, "1");
    assert.deepEqual(await month("2025-01-01", other), []);
    assert.deepEqual(await month("2024-12-02"), []);
    await db.exec("reset role; delete from household_members");
    for (const actor of [creator, outsider]) {
      await login(actor);
      assert.deepEqual(await month("2024-12-01"), []);
      assert.deepEqual(await byCategory("2024-12-01"), []);
      await assert.rejects(edit(id, 1, "2024-12-31"), { code: "PT409" });
      await assert.rejects(remove(id, 1), { code: "PT409" });
      await assert.rejects(create(crypto.randomUUID(), "2024-12-31"), {
        code: "42501",
      });
    }
    await db.exec("set role anon");
    await assert.rejects(month("2024-12-01"), { code: "42501" });
    await assert.rejects(remove(id, 1), { code: "42501" });
  });
});
