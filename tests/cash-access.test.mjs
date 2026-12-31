import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { seedUser, testDatabase, grantStepUp } from "./database.mjs";

const uuid = () => crypto.randomUUID();
const denied = { code: "42501" };

async function fixture(t) {
  const db = await testDatabase(t);
  const owner = await seedUser(db),
    member = await seedUser(db),
    stranger = await seedUser(db);
  // 003: removing members and revoking invitations need a step-up grant.
  await grantStepUp(db, owner);
  const unverified = await seedUser(db, { verified: false });
  const home = uuid(),
    other = uuid();
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
  await rows(
    "insert into households(id,name,owner_id) values ($1,'A',$3), ($2,'B',$3)",
    [home, other, owner],
  );
  await rows("insert into household_members values ($1,$2),($1,$3)", [
    home,
    member,
    unverified,
  ]);
  async function login(id, role = "authenticated") {
    await db.exec("set role " + role);
    await rows("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  async function remove() {
    await login(owner);
    await rows("select remove_member($1,$2)", [home, member]);
  }
  return {
    db,
    rows,
    login,
    remove,
    home,
    other,
    owner,
    member,
    stranger,
    unverified,
  };
}

test("only verified current members have ledger access and no client controls order or metadata", async (t) => {
  const {
    rows,
    login,
    remove,
    home,
    other,
    owner,
    member,
    stranger,
    unverified,
  } = await fixture(t);
  const [writer] = await rows(
    "select rolcanlogin,rolbypassrls,rolsuper from pg_roles where rolname='spendguard_cash_writer'",
  );
  assert.deepEqual(writer, {
    rolcanlogin: false,
    rolbypassrls: false,
    rolsuper: false,
  });
  const spend = (target) =>
    rows(
      `insert into expenses(household_id,spent_on,payee,category,amount_cents)
     values ($1,'2024-01-01','Store','Other',200) returning id`,
      [target],
    );
  await login(member);
  assert.deepEqual(await rows("select household_id from cash_state"), [
    { household_id: home },
  ]);
  const [{ id }] = await spend(home);
  await assert.rejects(spend(other), denied);
  for (const sql of [
    "insert into cash_state default values",
    "delete from cash_state",
    "update cash_state set revision=0,last_order=0",
    "update expenses set save_order=1",
    "insert into expenses(save_order) values (1)",
    "insert into expenses(created_by) values (gen_random_uuid())",
    "select * from auth.users",
    "select * from private.cash_requests",
    "select private.lock_cash_household(null)",
    "select private.cash_replay(null,null,null,null)",
    "select private.record_cash_request(null,null,null,null,null)",
  ]) {
    await assert.rejects(rows(sql), denied);
  }
  assert.equal(
    (
      await rows(
        "select pg_has_role(current_user,'spendguard_cash_writer','member') as inherits",
      )
    )[0].inherits,
    false,
  );
  const checkBlocked = async (actor) => {
    await login(actor);
    assert.deepEqual(await rows("select * from cash_state"), []);
    assert.deepEqual(await rows("select * from expenses"), []);
    await assert.rejects(spend(home), denied);
    await assert.rejects(
      rows("select update_expense($1,$2,1,'2024-01-01','Other','Store',100)", [
        home,
        id,
      ]),
      { code: "PT409" },
    );
    await assert.rejects(rows("select delete_expense($1,$2,1)", [home, id]), {
      code: "PT409",
    });
  };
  await checkBlocked(stranger);
  await checkBlocked(unverified);
  await remove();
  await checkBlocked(member);
  await login(owner);
  assert.deepEqual(await rows("select created_by,version from expenses"), [
    { created_by: member, version: 1 },
  ]);
  await login(stranger, "anon");
  await assert.rejects(rows("select * from cash_state"), denied);
  await assert.rejects(rows("select * from private.cash_requests"), denied);
});

test("snapshots hide actor IDs, apply edit rights and recheck access before unchanged reads", async (t) => {
  const {
    rows,
    login,
    remove,
    home,
    other,
    owner,
    member,
    stranger,
    unverified,
  } = await fixture(t);
  const query = { view: "statement", month: "2024-01", page: 1 };
  const read = async (target, known) =>
    (
      await rows("select public.cash_snapshot($1, $2) as result", [
        target,
        { ...query, known },
      ])
    )[0].result;
  await login(owner);
  await rows("select create_income($1,$2)", [
    home,
    {
      requestId: uuid(),
      id: uuid(),
      date: "2024-01-01",
      kind: "extra",
      description: "Refund",
      cents: "300",
    },
  ]);
  await login(member);
  await rows("select create_expense($1,$2,'2024-01-02','Other','Store',200)", [
    home,
    uuid(),
  ]);
  const view = await read(home);
  const [income, expense] = view.statement.rows;
  assert.equal(income.author, "owner");
  assert.equal(income.canEdit, false);
  assert.equal(income.description, "Refund");
  assert.equal(expense.author, "you");
  assert.equal(expense.canEdit, true);
  assert.equal(expense.category, "Other");
  assert.equal(expense.payee, "Store");
  assert.equal(expense.version, 1);
  assert.equal(JSON.stringify(view).includes(owner), false);
  const known = {
    ...query,
    household: home,
    pageUserId: member,
    today: view.today,
    revision: view.revision,
  };
  assert.deepEqual(await read(home, known), { unchanged: true });
  assert.equal(await read(other, known), null);
  await login(owner);
  const shared = await read(home, known);
  const alias = createHash("sha256")
    .update(home + ":" + member)
    .digest("hex")
    .slice(0, 8);
  assert.equal(shared.statement.rows[1].author, "member " + alias);
  assert.equal(shared.statement.rows[1].canEdit, true);
  assert.equal(JSON.stringify(shared).includes(member), false);
  await remove();
  for (const id of [member, stranger, unverified]) {
    await login(id);
    assert.equal(await read(home), null);
    assert.equal(await read(home, { ...known, pageUserId: id }), null);
  }
  await login(stranger, "anon");
  await assert.rejects(read(home), denied);
});

test("successful commands replay only within the current authorized scope", async (t) => {
  const { db, rows, login, remove, home, other, owner, member, unverified } =
    await fixture(t);
  // Simulate the role of a definer RPC while preserving the original JWT.
  const writer = (id) => login(id, "spendguard_cash_writer");
  const request = uuid(),
    id = uuid(),
    op = "updateIncome";
  const command = { id, cents: "120", expectedVersion: 2 },
    result = { key: id, version: 3 };
  const replay = async (target = home, body = command, action = op) =>
    (
      await rows("select private.cash_replay($1,$2,$3,$4) as result", [
        target,
        request,
        action,
        body,
      ])
    )[0].result;
  const record = (outcome) =>
    rows("select private.record_cash_request($1,$2,$3,$4,$5)", [
      home,
      request,
      op,
      command,
      outcome,
    ]);
  await writer(member);
  await assert.rejects(replay(other), denied);
  assert.equal(await replay(), null);
  await assert.rejects(record({ ...result, description: "Private" }), {
    code: "23514",
  });
  await db.exec("begin");
  await record(result);
  await db.exec("rollback");
  assert.equal(await replay(), null);
  await record(result);
  assert.deepEqual(
    await replay(home, { expectedVersion: 2, cents: "120", id }),
    result,
  );
  for (const body of [
    { ...command, id: uuid() },
    { ...command, cents: "121" },
    { ...command, expectedVersion: 3 },
  ])
    await assert.rejects(replay(home, body), { code: "PT409" });
  await assert.rejects(replay(home, command, "createIncome"), {
    code: "PT409",
  });
  await writer(owner);
  assert.equal(await replay(), null);
  assert.deepEqual(await rows("select * from private.cash_requests"), []);
  await record(result);
  assert.equal(await replay(other), null);
  await writer(unverified);
  await assert.rejects(replay(), denied);
  await remove();
  await writer(member);
  await assert.rejects(replay(), denied);
  await assert.rejects(record(result), denied);
  assert.deepEqual(await rows("select * from private.cash_requests"), []);
});

test("import receipts retain counts only and bind the selected row order", async (t) => {
  const { rows, login, owner, home } = await fixture(t);
  await login(owner, "spendguard_cash_writer");
  const request = uuid();
  const first = uuid(),
    second = uuid();
  const command = { rows: [first, second] };
  const counts = { saved: 2, skipped: 1 };
  await rows(
    "select private.record_cash_request($1,$2,'confirmImport',$3,$4)",
    [home, request, command, counts],
  );
  const replay = (payload) =>
    rows("select private.cash_replay($1,$2,'confirmImport',$3) as result", [
      home,
      request,
      payload,
    ]);
  assert.deepEqual(await replay(command), [{ result: counts }]);
  await assert.rejects(replay({ rows: [second, first] }), { code: "PT409" });
  assert.deepEqual(
    await rows(
      "select result,octet_length(command_digest) as bytes from private.cash_requests",
    ),
    [{ result: counts, bytes: 32 }],
  );
});
