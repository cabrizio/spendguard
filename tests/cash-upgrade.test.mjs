import assert from "node:assert/strict";
import { test } from "node:test";
import { seedUser, stagedDatabase, testDatabase } from "./database.mjs";

const uuid = () => crypto.randomUUID();
async function login(db, id) {
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
}

test("populated upgrade orders legacy ties without changing expenses, totals or grants", async (t) => {
  const { db, applyRemaining } = await stagedDatabase(
    t,
    "20261228000400_household_invitations.sql",
  );
  const owner = await seedUser(db);
  const a = uuid(),
    b = uuid(),
    empty = uuid();
  const ids = [uuid(), uuid(), uuid()].sort();
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  await rows(
    "insert into households(id,name,owner_id) values ($1,'A',$4),($2,'B',$4),($3,'C',$4)",
    [a, b, empty, owner],
  );
  await rows("insert into budgets values ($1,'2024-01-01','Other',2000)", [a]);
  await rows(
    `insert into expenses(id,household_id,created_by,created_at,spent_on,payee,category,amount_cents,version) values
    ($1,$4,$6,'2024-02-02','2024-01-02','One','Other',110,2),
    ($2,$4,$6,'2024-02-02','2024-01-03','Two','Other',210,1),
    ($3,$4,$6,'2024-02-01','2024-01-04','Three','Other',50,1),
    ($7,$5,$6,'2024-02-01','2024-01-04','Four','Other',150,1)`,
    [ids[1], ids[0], ids[2], a, b, owner, uuid()],
  );
  const baseline = async () => ({
    purchases: await rows(
      "select id,household_id,created_by,created_at,spent_on,category,payee,amount_cents,version from expenses order by id",
    ),
    totals: await rows("select * from monthly_totals($1,'2024-01-01')", [a]),
    categories: await rows(
      "select * from monthly_category_totals($1,'2024-01-01') order by category",
      [a],
    ),
    grants: await rows(
      "select column_name,privilege_type from information_schema.column_privileges where table_schema='public' and table_name='expenses' and grantee='authenticated' and column_name not in ('save_order','goal_vault_id') order by 1,2",
    ),
  });
  await login(db, owner);
  const before = await baseline();
  assert.equal(before.totals[0].remaining_cents, "1630");
  await db.exec("reset role");
  await applyRemaining();
  await login(db, owner);
  assert.deepEqual(await baseline(), before);
  const ordered = await rows(
    "select id,save_order::int as n from expenses where household_id=$1 order by save_order",
    [a],
  );
  assert.deepEqual(
    ordered,
    [ids[2], ids[0], ids[1]].map((id, i) => ({ id, n: i + 1 })),
  );
  assert.deepEqual(
    (await rows("select last_order::int as n from cash_state order by 1")).map(
      (r) => r.n,
    ),
    [0, 1, 3],
  );
  const [direct] = await rows(
    `insert into expenses(household_id,spent_on,category,payee,amount_cents)
     values ($1,'2024-01-05','Other','New',1) returning save_order::int as n`,
    [a],
  );
  assert.equal(direct.n, 4);
});

test("fresh ledger tracks committed changes, preserving order and existing RPC behavior", async (t) => {
  const db = await testDatabase(t);
  const owner = await seedUser(db),
    home = uuid(),
    id = uuid();
  const rows = async (sql, args = [home]) => (await db.query(sql, args)).rows;
  await login(db, owner);
  await rows("insert into households(id,name) values ($1,'New')");
  const state = async () =>
    (
      await rows(
        "select last_order::int as n,revision::int as rev from cash_state where household_id=$1",
      )
    )[0];
  assert.deepEqual(await state(), { n: 0, rev: 0 });
  const create = () =>
    rows("select * from create_expense($1,$2,'2024-01-02','Other','New',101)", [
      home,
      id,
    ]);
  const [first] = await create();
  assert.equal(Number(first.save_order), 1);
  assert.deepEqual(await state(), { n: 1, rev: 1 });
  assert.deepEqual(await create(), [first]);
  assert.equal((await state()).rev, 1);
  const [updated] = await rows(
    "select * from update_expense($1,$2,1,'2024-01-01','Other','Moved',101)",
    [home, id],
  );
  assert.equal(updated.save_order, first.save_order);
  assert.equal(updated.version, 2);
  assert.equal((await state()).rev, 2);
  await assert.rejects(rows("select delete_expense($1,$2,1)", [home, id]), {
    code: "PT409",
  });
  assert.equal((await state()).rev, 2);
  await rows("select delete_expense($1,$2,2)", [home, id]);
  assert.equal((await state()).rev, 3);
  const [next] =
    await rows(`insert into expenses(household_id,spent_on,category,payee,amount_cents)
    values ($1,'2024-01-01','Other','Direct',2) returning save_order`);
  assert.ok(next.save_order > first.save_order);
  assert.equal((await state()).rev, 4);
});
