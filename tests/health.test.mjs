import { test } from "node:test";
import assert from "node:assert/strict";
import { seedUser, testDatabase, actAs } from "./database.mjs";

// 004 data-model.md#publichealth_check-returns-boolean
test("health_check answers for the Data API roles only", async (t) => {
  const db = await testDatabase(t);
  const user = await seedUser(db);
  const call = () =>
    db.query("select public.health_check() as ok").then((r) => r.rows[0].ok);

  await db.exec("set role anon");
  assert.equal(await call(), true);
  await db.exec("reset role");

  await actAs(db, user);
  assert.equal(await call(), true);
  await db.exec("reset role");

  // Any other role relies on PUBLIC, which has no execute grant.
  await db.exec("create role outsider; set role outsider");
  await assert.rejects(call, /permission denied/);
  await db.exec("reset role");
});

test("health_check reads no tables and runs as the caller", async (t) => {
  const db = await testDatabase(t);
  const {
    rows: [fn],
  } = await db.query(
    `select prosrc, prosecdef, provolatile, proconfig
       from pg_proc where oid = 'public.health_check()'::regprocedure`,
  );
  assert.equal(fn.prosrc.trim(), "select true");
  assert.equal(fn.prosecdef, false);
  assert.equal(fn.provolatile, "s");
  assert.deepEqual(fn.proconfig, ['search_path=""']);
});
