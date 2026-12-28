import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("family budget policies", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  // Minimal Supabase auth contract for a fresh PostgreSQL instance.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select current_setting('request.jwt.claim.sub', true)::uuid
    $$;
    grant usage on schema auth to authenticated;
  `);
  const root = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(root))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    await db.exec(await readFile(new URL(file, root), "utf8"));
  }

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
      assert.equal(
        (await db.query("update expenses set amount_cents=500")).affectedRows,
        1,
      );
      await assert.rejects(
        db.query("update expenses set created_by=$1", [owner]),
        /permission denied/,
      );
      assert.equal((await db.query("delete from expenses")).affectedRows, 1);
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
    assert.equal((await db.query("delete from expenses")).affectedRows, 0);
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
      assert.equal(
        (await db.query("update expenses set amount_cents=125")).affectedRows,
        1,
      );
    },
  );
  await t.test("anonymous access denied", async () => {
    await db.exec("set role anon");
    await assert.rejects(expenses(), /permission denied/);
  });
});
