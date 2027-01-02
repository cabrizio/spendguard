import assert from "node:assert/strict";
import { test } from "node:test";
import { actAs, seedSession, seedUser, testDatabase } from "./database.mjs";

// 003 T005: household access needs a verified identity and a live session.
async function fixture(t) {
  const db = await testDatabase(t);
  const owner = await seedUser(db);
  const member = await seedUser(db);
  const unverified = await seedUser(db, { verified: false });
  const home = crypto.randomUUID();
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  await rows(
    "insert into households(id,name,owner_id) values ($1,'Maple',$2)",
    [home, owner],
  );
  await rows("insert into household_members values ($1,$2),($1,$3)", [
    home,
    member,
    unverified,
  ]);
  const visible = async () =>
    (await rows("select id from households where id=$1", [home])).length;
  const reset = () => db.exec("reset role");
  return { db, rows, owner, member, unverified, home, visible, reset };
}

const income = (id = crypto.randomUUID()) => ({
  requestId: crypto.randomUUID(),
  id,
  date: "2000-01-03",
  kind: "extra",
  cents: "1000",
});

test("a live session sees its household and a revoked one sees nothing", async (t) => {
  const { db, rows, owner, member, home, visible, reset } = await fixture(t);
  await actAs(db, member);
  assert.equal(await visible(), 1);
  assert.equal((await rows("select * from household_members")).length, 1);

  // Sign-out elsewhere deletes the Auth session row. The token stays valid.
  await reset();
  await rows("delete from auth.sessions where id=$1", [member]);
  await actAs(db, member);
  assert.equal(await visible(), 0);
  assert.equal((await rows("select * from household_members")).length, 0);
  assert.equal((await rows("select * from expenses")).length, 0);
  assert.equal((await rows("select * from cash_state")).length, 0);
  assert.equal(
    await rows('select cash_snapshot($1,\'{"view":"summary"}\')', [home]).then(
      (r) => r[0].cash_snapshot,
    ),
    null,
  );
  await assert.rejects(rows("select create_income($1,$2)", [home, income()]), {
    code: "42501",
  });

  // A second device for the same person keeps working.
  await reset();
  const phone = await seedSession(db, owner);
  await rows("delete from auth.sessions where id=$1", [owner]);
  await actAs(db, owner, phone);
  assert.equal(await visible(), 1);
  await rows("select create_income($1,$2)", [home, income()]);
  await actAs(db, owner, owner);
  assert.equal(await visible(), 0);
  await assert.rejects(rows("select household_access($1)", [home]), {
    code: "42501",
  });
  await assert.rejects(rows("select remove_member($1,$2)", [home, member]), {
    code: "42501",
  });
});

test("expired, foreign and malformed sessions are denied", async (t) => {
  const { db, rows, owner, member, visible, reset } = await fixture(t);
  await rows(
    "update auth.sessions set not_after = now() - interval '1 second' where id=$1",
    [member],
  );
  await actAs(db, member);
  assert.equal(await visible(), 0);

  // A session ID that belongs to someone else never grants access.
  await actAs(db, member, owner);
  assert.equal(await visible(), 0);

  await reset();
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: owner, session_id: "not-a-uuid" }),
  ]);
  await db.exec("set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    owner,
  ]);
  assert.equal(await visible(), 0);
  await reset();
  await db.query("select set_config('request.jwt.claims', '', false)");
  await actAs(db, owner);
  assert.equal(await visible(), 1);
});

test("unverified members stay denied even with a live session", async (t) => {
  const { db, unverified, visible } = await fixture(t);
  await actAs(db, unverified);
  assert.equal(await visible(), 0);
});

test("record_denial stores only who, what and when, and never raises", async (t) => {
  const { db, rows, member, reset } = await fixture(t);
  await actAs(db, member);
  await rows("select record_denial('account.snapshot')");
  await rows("select record_denial('Not A Kind; drop table x')");
  await rows("select record_denial(null)");
  await assert.rejects(rows("select * from private.security_denials"), {
    code: "42501",
  });
  await reset();
  const logged = await rows(
    "select actor_id, request_kind from private.security_denials",
  );
  assert.deepEqual(logged, [
    { actor_id: member, request_kind: "account.snapshot" },
  ]);
  const columns = await rows(
    "select column_name from information_schema.columns where table_schema='private' and table_name='security_denials' order by ordinal_position",
  );
  assert.deepEqual(
    columns.map((c) => c.column_name),
    ["id", "actor_id", "request_kind", "occurred_at"],
  );

  // Rows older than 90 days are purged on the next insert.
  await rows(
    "update private.security_denials set occurred_at = now() - interval '91 days'",
  );
  await actAs(db, member);
  await rows("select record_denial('expenses.write')");
  await reset();
  assert.deepEqual(
    (await rows("select request_kind from private.security_denials")).map(
      (r) => r.request_kind,
    ),
    ["expenses.write"],
  );
});
